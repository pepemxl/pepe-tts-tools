"""Piper neural TTS engine.

Piper is the primary engine — its `es_MX-*` voices sound natural where
espeak-ng's formant synth does not. It does not support inline phoneme
markup, so annotation-based pronunciation overrides are handled by
substituting the original text with the user-supplied respelling before
synthesis (see `tts.apply_annotations_text`).
"""
from __future__ import annotations

import io
import os
import wave
from functools import lru_cache
from pathlib import Path

from piper import PiperVoice

VOICES_DIR = Path(os.environ.get("VOICES_DIR", "/voices"))


class PiperError(RuntimeError):
    pass


def list_voices() -> list[dict]:
    """Scan VOICES_DIR for *.onnx + *.onnx.json pairs."""
    voices: list[dict] = []
    if not VOICES_DIR.exists():
        return voices
    for onnx in sorted(VOICES_DIR.glob("*.onnx")):
        config = Path(str(onnx) + ".json")
        if not config.exists():
            continue
        name = onnx.stem  # e.g. "es_MX-ald-medium"
        parts = name.split("-", 2)
        language = parts[0] if parts else name
        voices.append({"code": name, "language": language, "name": name})
    return voices


@lru_cache(maxsize=4)
def _load(name: str) -> PiperVoice:
    path = VOICES_DIR / f"{name}.onnx"
    if not path.exists():
        raise PiperError(f"voice not found: {name} (looked in {VOICES_DIR})")
    return PiperVoice.load(str(path))


def synthesize(text: str, voice_name: str, length_scale: float = 1.0) -> bytes:
    """Synthesize WAV bytes. Runs synchronously — call from a thread."""
    voice = _load(voice_name)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav_file:
        voice.synthesize(text, wav_file, length_scale=length_scale)
    return buf.getvalue()


def preload(name: str) -> None:
    """Best-effort warm-up so the first request is fast."""
    try:
        _load(name)
    except Exception:
        pass
