"""Synthesis orchestration.

Engines:
- `piper`: neural, natural-sounding voices (default). Annotations become
  literal text substitutions ("respellings").
- `espeak`: formant synth, but supports inline phoneme markup and SSML.
  Annotations become `[[phoneme]]` markup in the chosen alphabet.
- `coqui`: XTTS v2 cloning from a single reference clip.
- `profile`: XTTS v2 cloning from a Voice Studio profile (several takes,
  saved modulation and settings — see `voice_studio`).

Every engine emits WAV; `audio_fx` applies the optional modulation and
transcodes to the requested format in a single ffmpeg pass.
"""
from __future__ import annotations

import asyncio
import re
import shutil
from typing import Iterable

from . import audio_fx, coqui_engine, piper_engine, voice_studio
from .models import Annotation, PhonemeAlphabet, SynthesisRequest

ESPEAK_BIN = shutil.which("espeak-ng") or "espeak-ng"
FFMPEG_BIN = shutil.which("ffmpeg") or "ffmpeg"


class TTSError(RuntimeError):
    pass


def _phoneme_markup(phonemes: str, _alphabet: PhonemeAlphabet) -> str:
    safe = phonemes.replace("]]", "] ]")
    return f"[[{safe}]]"


def _sorted_annotations(annotations: Iterable[Annotation]) -> list[Annotation]:
    return sorted(
        (a for a in annotations if a.text),
        key=lambda a: len(a.text),
        reverse=True,
    )


def apply_annotations_espeak(text: str, annotations: Iterable[Annotation]) -> str:
    """Substitute annotated spans with espeak `[[...]]` phoneme markup."""
    out = text
    for ann in _sorted_annotations(annotations):
        out = re.sub(re.escape(ann.text), _phoneme_markup(ann.phonemes, ann.alphabet), out)
    return out


def apply_annotations_text(text: str, annotations: Iterable[Annotation]) -> str:
    """Substitute annotated spans with their `phonemes` as literal text.

    For neural engines without phoneme markup. The user supplies a
    respelling and we feed it straight to the model.
    """
    out = text
    for ann in _sorted_annotations(annotations):
        out = re.sub(re.escape(ann.text), ann.phonemes, out)
    return out


async def _run(cmd: list[str], stdin: bytes | None = None) -> bytes:
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdin=asyncio.subprocess.PIPE if stdin is not None else None,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate(stdin)
    if proc.returncode != 0:
        raise TTSError(
            f"{cmd[0]} exited with {proc.returncode}: {stderr.decode(errors='replace')}"
        )
    return stdout


async def _synthesize_espeak(req: SynthesisRequest) -> bytes:
    prepared = apply_annotations_espeak(req.text, req.annotations)
    cmd = [
        ESPEAK_BIN,
        "-v", req.voice,
        "-s", str(req.rate),
        "-p", str(req.pitch),
        "-a", str(req.volume),
        "--stdout",
    ]
    if req.ssml:
        cmd.append("-m")
    cmd.append(prepared)
    return await _run(cmd)


async def _synthesize_piper(req: SynthesisRequest) -> bytes:
    prepared = apply_annotations_text(req.text, req.annotations)
    # Piper's length_scale: 1.0 = the voice's default tempo. We anchor
    # the user-facing wpm slider at 175 so the default feels natural.
    length_scale = 175.0 / max(req.rate, 1)
    return await asyncio.to_thread(
        piper_engine.synthesize, prepared, req.voice, length_scale
    )


async def _synthesize_coqui(req: SynthesisRequest) -> bytes:
    prepared = apply_annotations_text(req.text, req.annotations)
    if req.seseo and req.language == "es":
        prepared = coqui_engine.apply_seseo(prepared)
    # XTTS's `speed` is a linear multiplier (1.0 default). Map the wpm
    # slider the same way Piper does so the UI control stays consistent.
    speed = req.rate / 175.0
    return await asyncio.to_thread(
        coqui_engine.synthesize, prepared, req.voice, req.language, speed
    )


async def _synthesize_profile(req: SynthesisRequest) -> tuple[bytes, list[str]]:
    """Clone with a profile; return (wav, post-processing filters)."""
    profile = voice_studio.get_profile(req.voice)
    mod = req.modulation or profile.modulation
    refs = await voice_studio.reference_paths(profile, mod)

    prepared = apply_annotations_text(req.text, req.annotations)
    if (req.seseo or profile.seseo) and req.language == "es":
        prepared = coqui_engine.apply_seseo(prepared)
    wav = await asyncio.to_thread(
        coqui_engine.synthesize_refs,
        prepared, refs, req.language, req.rate / 175.0,
        req.temperature if req.temperature is not None else profile.temperature,
    )
    sr, _ = audio_fx.wav_info(wav)
    # Pitch already baked into the references for stage="reference".
    filters = audio_fx.build_filters(mod, sr, pitch=mod.stage != "reference")
    return wav, filters


async def synthesize(req: SynthesisRequest) -> bytes:
    if req.engine == "profile":
        wav_bytes, filters = await _synthesize_profile(req)
    else:
        if req.engine == "piper":
            wav_bytes = await _synthesize_piper(req)
        elif req.engine == "coqui":
            wav_bytes = await _synthesize_coqui(req)
        else:
            wav_bytes = await _synthesize_espeak(req)
        filters = []
        if req.modulation is not None:
            sr, _ = audio_fx.wav_info(wav_bytes)
            filters = audio_fx.build_filters(req.modulation, sr)

    return await audio_fx.render(wav_bytes, req.format, filters)


async def phonemize(text: str, voice: str, alphabet: PhonemeAlphabet) -> str:
    cmd = [ESPEAK_BIN, "-v", voice, "-q"]
    if alphabet == "ipa":
        cmd.append("--ipa")
    elif alphabet == "kirshenbaum":
        cmd += ["-x"]
    else:
        cmd += ["-X"]
    cmd.append(text)
    out = await _run(cmd)
    return out.decode("utf-8", errors="replace").strip()


async def list_espeak_voices() -> list[dict]:
    """Parse `espeak-ng --voices` output.

    Columns: Pty | Language | Age/Gender | VoiceName | File | Other Languages
    espeak-ng's `-v` flag accepts the Language code (col 2) or a voice
    file path, but NOT the long VoiceName (col 4) — so we use the
    language code as the canonical code and surface the VoiceName as the
    human-readable name.
    """
    raw = await _run([ESPEAK_BIN, "--voices"])
    lines = raw.decode("utf-8", errors="replace").splitlines()[1:]
    voices: list[dict] = []
    for line in lines:
        parts = line.split()
        if len(parts) < 4:
            continue
        code = parts[1]
        name = parts[3]
        voices.append({"code": code, "language": code, "name": name})
    return voices
