"""Audio post-processing: voice modulation + format transcoding via ffmpeg.

Modulation is engine-agnostic — it runs on the WAV any engine emits, on
recorded takes (instant preview without XTTS) and on reference clips
before cloning (`stage="reference"`).

Pitch shifting uses ffmpeg's `rubberband` filter when available (keeps
tempo constant and can preserve formants, so a +3 semitone shift still
sounds like *you*, not a chipmunk). Without librubberband we fall back to
`asetrate` + `atempo`, which always shifts formants together with pitch.
"""
from __future__ import annotations

import asyncio
import shutil
import subprocess
import tempfile
import wave
import io
from functools import lru_cache
from pathlib import Path

from .models import AudioFormat, Modulation

FFMPEG_BIN = shutil.which("ffmpeg") or "ffmpeg"


class AudioFxError(RuntimeError):
    pass


@lru_cache(maxsize=1)
def has_rubberband() -> bool:
    try:
        out = subprocess.run(
            [FFMPEG_BIN, "-hide_banner", "-filters"],
            capture_output=True, text=True, timeout=10,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return False
    return any(line.split()[1:2] == ["rubberband"] for line in out.splitlines() if line.strip())


async def run_ffmpeg(args: list[str]) -> bytes:
    proc = await asyncio.create_subprocess_exec(
        FFMPEG_BIN, "-hide_banner", "-loglevel", "error", "-y", *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, stderr = await proc.communicate()
    if proc.returncode != 0:
        raise AudioFxError(f"ffmpeg exited with {proc.returncode}: {stderr.decode(errors='replace')}")
    return stdout


def wav_info(data: bytes) -> tuple[int, float]:
    """Return (sample_rate, duration_seconds) of WAV bytes."""
    try:
        with wave.open(io.BytesIO(data), "rb") as wf:
            sr = wf.getframerate()
            return sr, wf.getnframes() / float(sr)
    except (wave.Error, EOFError) as e:
        raise AudioFxError(f"invalid WAV data: {e}") from e


def wav_file_duration(path: Path) -> float:
    return wav_info(path.read_bytes())[1]


def _atempo_chain(factor: float) -> list[str]:
    """`atempo` only accepts 0.5–2.0 per instance; chain to cover any factor."""
    chain: list[str] = []
    while factor > 2.0:
        chain.append("atempo=2.0")
        factor /= 2.0
    while factor < 0.5:
        chain.append("atempo=0.5")
        factor /= 0.5
    if abs(factor - 1.0) > 1e-4:
        chain.append(f"atempo={factor:.6f}")
    return chain


def build_filters(
    mod: Modulation | None,
    sample_rate: int,
    *,
    pitch: bool = True,
    rest: bool = True,
) -> list[str]:
    """Translate a Modulation into an ffmpeg `-af` filter list.

    `pitch=False` skips the pitch/formant shift (already baked into the
    cloning reference); `rest=False` keeps only the pitch shift (used to
    build modulated reference clips).
    """
    if mod is None:
        return []
    filters: list[str] = []
    ratio = 2.0 ** (mod.pitch_semitones / 12.0) if pitch else 1.0
    tempo = mod.tempo if rest else 1.0
    shift = abs(ratio - 1.0) > 1e-4
    stretch = abs(tempo - 1.0) > 1e-4

    if shift or stretch:
        if has_rubberband():
            formant = "preserved" if mod.preserve_formants else "shifted"
            filters.append(
                f"rubberband=pitch={ratio:.6f}:tempo={tempo:.6f}"
                f":formant={formant}:pitchq=quality"
            )
        else:
            if shift:
                filters.append(f"asetrate={round(sample_rate * ratio)}")
                filters.append(f"aresample={sample_rate}")
            # asetrate speeds playback up by `ratio`; compensate, then apply tempo.
            filters += _atempo_chain(tempo / ratio)

    if rest:
        if abs(mod.bass_db) > 0.05:
            filters.append(f"bass=g={mod.bass_db:.2f}")
        if abs(mod.treble_db) > 0.05:
            filters.append(f"treble=g={mod.treble_db:.2f}")
        if abs(mod.gain_db) > 0.05:
            filters.append(f"volume={mod.gain_db:.2f}dB")
        if mod.gain_db > 0.05 or mod.bass_db > 0.05 or mod.treble_db > 0.05:
            filters.append("alimiter=limit=0.97")
    return filters


def codec_args(fmt: AudioFormat) -> list[str]:
    if fmt == "flac":
        return ["-c:a", "flac"]
    if fmt == "ogg":
        return ["-c:a", "libvorbis", "-q:a", "5"]
    if fmt == "webm":
        return ["-c:a", "libopus", "-b:a", "96k", "-f", "webm"]
    return ["-c:a", "pcm_s16le", "-f", "wav"]


async def render(wav_bytes: bytes, fmt: AudioFormat, filters: list[str]) -> bytes:
    """Apply `filters` and encode to `fmt`. No-op for plain WAV without filters."""
    if fmt == "wav" and not filters:
        return wav_bytes
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "in.wav"
        src.write_bytes(wav_bytes)
        dst = Path(tmp) / f"out.{fmt}"
        args = ["-i", str(src)]
        if filters:
            args += ["-af", ",".join(filters)]
        args += codec_args(fmt) + [str(dst)]
        await run_ffmpeg(args)
        return dst.read_bytes()


async def modulate(wav_bytes: bytes, mod: Modulation | None, fmt: AudioFormat = "wav",
                   *, pitch: bool = True, rest: bool = True) -> bytes:
    sr, _ = wav_info(wav_bytes)
    return await render(wav_bytes, fmt, build_filters(mod, sr, pitch=pitch, rest=rest))


# Trim leading/trailing silence, then loudness-normalize. Used for recorded
# takes so XTTS gets consistent, clean conditioning audio.
_TRIM = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.15"
NORMALIZE_TAKE_FILTER = ",".join([
    _TRIM, "areverse", _TRIM, "areverse",
    "highpass=f=70",
    "loudnorm=I=-20:TP=-2:LRA=11",
])


async def normalize_take(src: Path, dst: Path) -> float:
    """Decode any audio file into a clean mono 22.05 kHz WAV take. Returns duration."""
    await run_ffmpeg([
        "-i", str(src),
        "-af", NORMALIZE_TAKE_FILTER,
        "-ac", "1", "-ar", "22050", "-c:a", "pcm_s16le",
        str(dst),
    ])
    return wav_file_duration(dst)
