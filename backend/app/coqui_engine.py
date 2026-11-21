"""Coqui XTTS v2 voice-cloning engine.

XTTS v2 is a zero-shot multilingual TTS that conditions on a short
reference clip (`speaker_wav`) to clone the speaker's voice. We load
the model once at startup (~1.5 GB into RAM) and reuse it across
requests.

License note: the upstream model is released under the Coqui Public
Model License (CPML), which restricts use to non-commercial purposes.
"""
from __future__ import annotations

import io
import logging
import os
import re
import wave
from pathlib import Path
from threading import Lock

import numpy as np
from TTS.api import TTS

VOICES_DIR = Path(os.environ.get("VOICES_DIR", "/voices"))
REFS_DIR = VOICES_DIR / "refs"
MODEL_NAME = "tts_models/multilingual/multi-dataset/xtts_v2"

SUPPORTED_LANGUAGES = [
    "es", "en", "fr", "de", "it", "pt", "pl", "tr",
    "ru", "nl", "cs", "ar", "zh-cn", "hu", "ko", "ja", "hi",
]

log = logging.getLogger("coqui")

_model: TTS | None = None
_model_lock = Lock()


class CoquiError(RuntimeError):
    pass


def _get_model() -> TTS:
    global _model
    with _model_lock:
        if _model is None:
            _model = TTS(MODEL_NAME, progress_bar=False, gpu=False)
        return _model


def preload() -> None:
    """Warm the model so the first request isn't blocked on cold-load."""
    try:
        _get_model()
    except Exception:
        pass


def list_refs() -> list[dict]:
    """List reference clips available for cloning."""
    if not REFS_DIR.exists():
        return []
    out: list[dict] = []
    for wav in sorted(REFS_DIR.glob("*.wav")):
        out.append({"code": wav.stem, "language": "", "name": wav.stem})
    return out


def ref_path(name: str) -> Path:
    """Resolve a reference clip path; raises if not found."""
    p = REFS_DIR / f"{name}.wav"
    if not p.exists():
        raise CoquiError(f"reference clip not found: {name}")
    return p


# Match `c` immediately followed by e/é/i/í (any case). XTTS's phonemizer
# is grapheme-driven, so rewriting `ce/ci/z` to `se/si/s` forces seseo
# (Latin American /s/) where it would otherwise produce Castilian /θ/.
_C_BEFORE_EI = re.compile(r"[cC](?=[eéiíEÉIÍ])")


def _replace_soft_c(m: re.Match) -> str:
    return "S" if m.group(0) == "C" else "s"


def apply_seseo(text: str) -> str:
    """Rewrite Spanish text so XTTS produces seseo (Mexican / Latin American)
    instead of Castilian theta. Pure spelling substitution — no parser, so
    proper nouns get rewritten too (Cervantes → Servantes); usually desired."""
    text = _C_BEFORE_EI.sub(_replace_soft_c, text)
    return text.replace("z", "s").replace("Z", "S")


def synthesize(text: str, ref_name: str, language: str, speed: float = 1.0) -> bytes:
    """Synthesize WAV bytes in the cloned voice. Run from a thread."""
    return synthesize_refs(text, [ref_path(ref_name)], language, speed)


# XTTS recomputes the speaker conditioning from the reference audio on
# every call. Profiles reuse the same takes for many requests (one per
# language), so cache the latents keyed by (path, mtime) of each clip.
_latents_cache: dict[tuple, tuple] = {}
_LATENTS_CACHE_MAX = 16
# Inference is CPU-bound and the model isn't designed for concurrent use.
_infer_lock = Lock()


def _check_language(language: str) -> None:
    if language not in SUPPORTED_LANGUAGES:
        raise CoquiError(
            f"language {language!r} not supported by XTTS v2 "
            f"(supported: {', '.join(SUPPORTED_LANGUAGES)})"
        )


def _conditioning(model, refs: list[Path]) -> tuple:
    key = tuple((str(p), p.stat().st_mtime_ns) for p in refs)
    hit = _latents_cache.get(key)
    if hit is not None:
        return hit
    log.info("computing XTTS speaker latents from %d clip(s)", len(refs))
    latents = model.get_conditioning_latents(audio_path=[str(p) for p in refs])
    if len(_latents_cache) >= _LATENTS_CACHE_MAX:
        _latents_cache.pop(next(iter(_latents_cache)))
    _latents_cache[key] = latents
    return latents


def synthesize_refs(
    text: str,
    refs: list[Path],
    language: str,
    speed: float = 1.0,
    temperature: float = 0.75,
) -> bytes:
    """Clone from one or more reference clips (XTTS averages them).

    `temperature` controls expressiveness: low = stable/monotone,
    high = more varied intonation (and more risk of artifacts).
    """
    _check_language(language)
    if not refs:
        raise CoquiError("at least one reference clip is required")
    for p in refs:
        if not p.exists():
            raise CoquiError(f"reference clip not found: {p.name}")

    tts = _get_model()
    with _infer_lock:
        model = getattr(getattr(tts, "synthesizer", None), "tts_model", None)
        if model is not None and hasattr(model, "get_conditioning_latents"):
            gpt_cond_latent, speaker_embedding = _conditioning(model, refs)
            out = model.inference(
                text,
                language,
                gpt_cond_latent,
                speaker_embedding,
                temperature=temperature,
                speed=speed,
                enable_text_splitting=True,
            )
            sample_rate = model.config.audio.output_sample_rate
            return _to_wav_bytes(out["wav"], sample_rate)

        # Fallback: high-level API (no latent cache, default temperature).
        log.warning("XTTS low-level API unavailable; using tts.tts() fallback")
        audio = tts.tts(
            text=text,
            speaker_wav=[str(p) for p in refs],
            language=language,
            speed=speed,
        )
        return _to_wav_bytes(audio, tts.synthesizer.output_sample_rate)


def _to_wav_bytes(audio: list | np.ndarray, sample_rate: int) -> bytes:
    arr = np.asarray(audio, dtype=np.float32)
    # Clip to [-1, 1] and convert to int16 PCM.
    arr = np.clip(arr, -1.0, 1.0)
    pcm = (arr * 32767.0).astype(np.int16)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.tobytes())
    return buf.getvalue()
