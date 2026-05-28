import asyncio
import io
import logging
import os
import re
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from . import coqui_engine, piper_engine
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


app = FastAPI(title="pepe-tts-tools", version="0.3.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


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
    except (TTSError, piper_engine.PiperError, coqui_engine.CoquiError) as e:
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
