"""Wrapper around espeak-ng + ffmpeg.

espeak-ng is used as the synthesis engine because it has first-class
support for phoneme input (IPA, Kirshenbaum, internal) and SSML, which
makes it a good fit for annotation-driven pronunciation control.
"""
from __future__ import annotations

import asyncio
import re
import shutil
import tempfile
from pathlib import Path
from typing import Iterable

from .models import Annotation, AudioFormat, PhonemeAlphabet, SynthesisRequest

ESPEAK_BIN = shutil.which("espeak-ng") or "espeak-ng"
FFMPEG_BIN = shutil.which("ffmpeg") or "ffmpeg"


class TTSError(RuntimeError):
    pass


def _phoneme_markup(phonemes: str, alphabet: PhonemeAlphabet) -> str:
    """Wrap phonemes in the markup espeak-ng expects.

    espeak-ng reads bracketed phonemes inline: ``[[t@m'A:tO]]`` for its
    own set, IPA or Kirshenbaum once enabled with --ipa / -x.
    """
    # Escape closing brackets to avoid breaking the markup
    safe = phonemes.replace("]]", "] ]")
    return f"[[{safe}]]"


def apply_annotations(text: str, annotations: Iterable[Annotation]) -> str:
    """Replace annotated substrings with espeak phoneme markup.

    Longest matches are substituted first so that an annotation for
    "New York" wins over one for "York".
    """
    sorted_ann = sorted(annotations, key=lambda a: len(a.text), reverse=True)
    out = text
    for ann in sorted_ann:
        if not ann.text:
            continue
        markup = _phoneme_markup(ann.phonemes, ann.alphabet)
        out = re.sub(re.escape(ann.text), markup, out)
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


async def synthesize(req: SynthesisRequest) -> bytes:
    """Synthesize speech and return audio bytes in the requested format."""
    prepared = apply_annotations(req.text, req.annotations)

    espeak_cmd = [
        ESPEAK_BIN,
        "-v", req.voice,
        "-s", str(req.rate),
        "-p", str(req.pitch),
        "-a", str(req.volume),
        "--stdout",
    ]
    if req.ssml:
        espeak_cmd.append("-m")

    with tempfile.TemporaryDirectory() as tmp:
        wav_path = Path(tmp) / "out.wav"
        # espeak-ng writes WAV to stdout when --stdout is given; capture it.
        wav_bytes = await _run(espeak_cmd + [prepared])
        wav_path.write_bytes(wav_bytes)

        if req.format == "wav":
            return wav_bytes

        out_path = Path(tmp) / f"out.{req.format}"
        ff_cmd = [FFMPEG_BIN, "-y", "-i", str(wav_path)]
        ff_cmd += _ffmpeg_codec_args(req.format)
        ff_cmd.append(str(out_path))
        await _run(ff_cmd)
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
    """Return phoneme transcription for the given text."""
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


async def list_voices() -> list[dict]:
    """Parse `espeak-ng --voices` into a structured list."""
    raw = await _run([ESPEAK_BIN, "--voices"])
    lines = raw.decode("utf-8", errors="replace").splitlines()[1:]
    voices: list[dict] = []
    for line in lines:
        parts = line.split()
        if len(parts) < 4:
            continue
        # Pty Language Age/Gender VoiceName File Other Languages
        language = parts[1]
        code = parts[3]
        name = " ".join(parts[3:4])
        voices.append({"code": code, "language": language, "name": name})
    return voices
