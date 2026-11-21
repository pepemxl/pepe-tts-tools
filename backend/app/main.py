import asyncio
import io
import logging
import os
import re
import tempfile
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from pydantic import BaseModel

from . import audio_fx, batch, coqui_engine, piper_engine, studio_routes, voice_studio
from .models import (
    PhonemizeRequest,
    PhonemizeResponse,
    SynthesisRequest,
    VoiceInfo,
    VoicesResponse,
)
from .tts import (
    FFMPEG_BIN,
    TTSError,
    _run,
    list_espeak_voices,
    phonemize,
    synthesize,
)

log = logging.getLogger("tts")
logging.basicConfig(level=logging.INFO)

MIME_TYPES = {
    "wav": "audio/wav",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
    "webm": "audio/webm",
}

MAX_REF_BYTES = 25 * 1024 * 1024  # 25 MB upload cap for reference clips
SAFE_NAME = re.compile(r"[^a-zA-Z0-9_-]+")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    log.info("Preloading default Piper voice…")
    piper_engine.preload("es_MX-ald-medium")
    # XTTS is large (~1.5 GB RAM); preload in a background thread so
    # the API comes up immediately and the first cloning request is fast.
    log.info("Preloading XTTS v2 in the background…")
    asyncio.get_event_loop().run_in_executor(None, coqui_engine.preload)
    yield


app = FastAPI(title="pepe-tts-tools", version="0.4.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(studio_routes.router)


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/api/voices", response_model=VoicesResponse)
async def voices() -> VoicesResponse:
    try:
        espeak = [VoiceInfo(**v) for v in await list_espeak_voices()]
    except TTSError as e:
        log.warning("espeak voice listing failed: %s", e)
        espeak = []
    return VoicesResponse(
        piper=[VoiceInfo(**v) for v in piper_engine.list_voices()],
        espeak=espeak,
        coqui=[VoiceInfo(**v) for v in coqui_engine.list_refs()],
        profile=[
            VoiceInfo(code=p.id, language=p.language, name=p.name)
            for p in voice_studio.list_profiles()
        ],
    )


@app.post("/api/phonemize", response_model=PhonemizeResponse)
async def phonemize_endpoint(req: PhonemizeRequest) -> PhonemizeResponse:
    try:
        ph = await phonemize(req.text, req.voice, req.alphabet)
        return PhonemizeResponse(phonemes=ph, alphabet=req.alphabet)
    except TTSError as e:
        raise HTTPException(500, str(e))


@app.post("/api/synthesize")
async def synthesize_endpoint(req: SynthesisRequest) -> StreamingResponse:
    try:
        audio = await synthesize(req)
    except voice_studio.ProfileNotFound as e:
        raise HTTPException(404, str(e))
    except (voice_studio.ProfileError, coqui_engine.CoquiError) as e:
        raise HTTPException(400, str(e))
    except (TTSError, piper_engine.PiperError, audio_fx.AudioFxError) as e:
        log.exception("synthesis failed")
        raise HTTPException(500, str(e))

    return StreamingResponse(
        io.BytesIO(audio),
        media_type=MIME_TYPES[req.format],
        headers={
            "Content-Disposition": f'attachment; filename="speech.{req.format}"',
            "Content-Length": str(len(audio)),
        },
    )


def _sanitize_ref_name(raw: str) -> str:
    name = SAFE_NAME.sub("_", raw).strip("_")[:64]
    if not name:
        raise HTTPException(400, "name must contain alphanumerics, '-' or '_'")
    return name


@app.get("/api/voice-refs", response_model=list[VoiceInfo])
async def list_voice_refs() -> list[VoiceInfo]:
    return [VoiceInfo(**v) for v in coqui_engine.list_refs()]


@app.post("/api/voice-refs", response_model=VoiceInfo)
async def upload_voice_ref(
    name: str = Form(...),
    file: UploadFile = File(...),
) -> VoiceInfo:
    """Accept any common audio file; normalize to mono 22 kHz WAV via ffmpeg."""
    safe = _sanitize_ref_name(name)

    data = await file.read()
    if len(data) > MAX_REF_BYTES:
        raise HTTPException(413, f"file exceeds {MAX_REF_BYTES} bytes")
    if not data:
        raise HTTPException(400, "empty upload")

    coqui_engine.REFS_DIR.mkdir(parents=True, exist_ok=True)
    suffix = Path(file.filename or "upload").suffix or ".bin"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(data)
        tmp_path = tmp.name

    dest = coqui_engine.REFS_DIR / f"{safe}.wav"
    try:
        # Normalize: mono, 22050 Hz, 16-bit PCM WAV — what XTTS expects.
        await _run([
            FFMPEG_BIN, "-y", "-i", tmp_path,
            "-ac", "1", "-ar", "22050", "-c:a", "pcm_s16le",
            str(dest),
        ])
    except TTSError as e:
        raise HTTPException(400, f"could not decode audio: {e}")
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass

    return VoiceInfo(code=safe, language="", name=safe)


@app.delete("/api/voice-refs/{name}")
async def delete_voice_ref(name: str) -> dict:
    safe = _sanitize_ref_name(name)
    path = coqui_engine.REFS_DIR / f"{safe}.wav"
    if not path.exists():
        raise HTTPException(404, "not found")
    path.unlink()
    return {"deleted": safe}


EXT_BY_MIME = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/flac": "flac",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/aac": "aac",
}


def _audio_ext(file: UploadFile) -> str:
    """Pick a sensible extension from filename, falling back to MIME type."""
    if file.filename:
        suffix = Path(file.filename).suffix.lstrip(".").lower()
        if suffix:
            return suffix
    mime = (file.content_type or "").split(";")[0].strip().lower()
    return EXT_BY_MIME.get(mime, "bin")


LOCAL_VOICE_EXTS = {".wav", ".webm", ".ogg", ".mp3", ".flac", ".m4a", ".aac"}
_TIMESTAMP_SUFFIX = re.compile(r"_\d{6}_\d{6}$")


def _local_voices_dir() -> Path:
    return batch.DATA_DIR / "voices"


@app.post("/api/local-voices")
async def save_local_voice(
    name: str = Form(...),
    file: UploadFile = File(...),
) -> dict:
    """Archive an uploaded/recorded clip to /data/voices/<name>_YYMMDD_HHMMSS.<ext>.

    Unlike /api/voice-refs, this preserves the original format (no ffmpeg
    re-encode) and writes to the host-mounted LOCAL_DATA volume.
    """
    safe = _sanitize_ref_name(name)
    data = await file.read()
    if not data:
        raise HTTPException(400, "empty upload")
    if len(data) > MAX_REF_BYTES:
        raise HTTPException(413, f"file exceeds {MAX_REF_BYTES} bytes")

    voices_dir = _local_voices_dir()
    voices_dir.mkdir(parents=True, exist_ok=True)

    timestamp = datetime.now().strftime("%y%m%d_%H%M%S")
    ext = _audio_ext(file)
    filename = f"{safe}_{timestamp}.{ext}"
    dest = voices_dir / filename
    dest.write_bytes(data)
    log.info("archived voice clip to %s (%d bytes)", dest, len(data))

    return {"filename": filename, "path": str(dest), "bytes": len(data)}


@app.get("/api/local-voices", response_model=list[str])
async def list_local_voices() -> list[str]:
    """List archived recordings in /data/voices/ that can be imported as refs."""
    d = _local_voices_dir()
    if not d.exists():
        return []
    return sorted(
        p.name
        for p in d.iterdir()
        if p.is_file() and p.suffix.lower() in LOCAL_VOICE_EXTS
    )


class ImportLocalVoiceRequest(BaseModel):
    filename: str
    name: str | None = None


@app.post("/api/voice-refs/import", response_model=VoiceInfo)
async def import_local_voice(req: ImportLocalVoiceRequest) -> VoiceInfo:
    """Copy + normalize a /data/voices/* file into /voices/refs/ as an XTTS reference."""
    if "/" in req.filename or ".." in req.filename:
        raise HTTPException(400, "filename must not contain path separators")
    src = _local_voices_dir() / req.filename
    if not src.exists() or not src.is_file():
        raise HTTPException(404, f"not found: {req.filename}")
    if src.suffix.lower() not in LOCAL_VOICE_EXTS:
        raise HTTPException(400, f"unsupported audio extension: {src.suffix}")

    if req.name:
        name = _sanitize_ref_name(req.name)
    else:
        # Strip a "_YYMMDD_HHMMSS" suffix added by /api/local-voices.
        stem = _TIMESTAMP_SUFFIX.sub("", src.stem)
        name = _sanitize_ref_name(stem)

    coqui_engine.REFS_DIR.mkdir(parents=True, exist_ok=True)
    dest = coqui_engine.REFS_DIR / f"{name}.wav"
    try:
        await _run([
            FFMPEG_BIN, "-y", "-i", str(src),
            "-ac", "1", "-ar", "22050", "-c:a", "pcm_s16le",
            str(dest),
        ])
    except TTSError as e:
        raise HTTPException(400, f"could not decode audio: {e}")

    log.info("imported %s -> %s", src, dest)
    return VoiceInfo(code=name, language="", name=name)


class BatchRequest(BaseModel):
    path: str | None = None  # None = process the entire input dir
    overrides: dict | None = None  # If set, replaces the asset's `defaults` block


@app.get("/api/batch/assets", response_model=list[str])
async def list_assets() -> list[str]:
    """List asset files visible to the batch processor."""
    if not batch.INPUT_DIR.exists():
        return []
    return sorted(
        p.name
        for p in batch.INPUT_DIR.iterdir()
        if p.suffix.lower() in {".json", ".csv", ".tsv"}
    )


@app.post("/api/batch", response_model=list[batch.BatchResult])
async def batch_endpoint(req: BatchRequest | None = None) -> list[batch.BatchResult]:
    """Process one asset or every asset in DATA_DIR/assets."""
    overrides = req.overrides if req else None
    try:
        if not req or not req.path:
            return await batch.process_dir(overrides=overrides)
        target = batch.resolve_safe(req.path)
    except ValueError as e:
        raise HTTPException(400, str(e))
    if not target.exists():
        raise HTTPException(404, f"not found: {req.path}")
    if target.is_dir():
        return await batch.process_dir(target, overrides=overrides)
    return [await batch.process_asset(target, overrides=overrides)]
