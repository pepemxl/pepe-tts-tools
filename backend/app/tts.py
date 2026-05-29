"""Synthesis orchestration.

Two engines are supported:
- `piper`: neural, natural-sounding voices (default). Annotations become
  literal text substitutions ("respellings").
- `espeak`: formant synth, but supports inline phoneme markup and SSML.
  Annotations become `[[phoneme]]` markup in the chosen alphabet.

ffmpeg handles format conversion from the WAV that both engines emit.
"""
from __future__ import annotations

import asyncio
import re
import shutil
import tempfile
from pathlib import Path
from typing import Iterable

from . import coqui_engine, piper_engine
from .models import Annotation, AudioFormat, PhonemeAlphabet, SynthesisRequest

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


async def synthesize(req: SynthesisRequest) -> bytes:
    if req.engine == "piper":
        wav_bytes = await _synthesize_piper(req)
    elif req.engine == "coqui":
        wav_bytes = await _synthesize_coqui(req)
    else:
        wav_bytes = await _synthesize_espeak(req)

    if req.format == "wav":
        return wav_bytes

    with tempfile.TemporaryDirectory() as tmp:
        wav_path = Path(tmp) / "in.wav"
        wav_path.write_bytes(wav_bytes)
        out_path = Path(tmp) / f"out.{req.format}"
        ff = [FFMPEG_BIN, "-y", "-i", str(wav_path)]
        ff += _ffmpeg_codec_args(req.format)
        ff.append(str(out_path))
        await _run(ff)
        return out_path.read_bytes()


def _ffmpeg_codec_args(fmt: AudioFormat) -> list[str]:
    if fmt == "flac":
        return ["-c:a", "flac"]
    if fmt == "ogg":
        return ["-c:a", "libvorbis", "-q:a", "5"]
    if fmt == "webm":
        return ["-c:a", "libopus", "-b:a", "96k", "-f", "webm"]
    return []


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
