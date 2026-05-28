import io
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from . import piper_engine
from .models import (
    PhonemizeRequest,
    PhonemizeResponse,
    SynthesisRequest,
    VoiceInfo,
    VoicesResponse,
)
from .tts import TTSError, list_espeak_voices, phonemize, synthesize

log = logging.getLogger("tts")
logging.basicConfig(level=logging.INFO)

MIME_TYPES = {
    "wav": "audio/wav",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
    "webm": "audio/webm",
}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Warm the default Mexican Spanish voice so the first request is fast.
    log.info("Preloading default Piper voice…")
    piper_engine.preload("es_MX-ald-medium")
    yield


app = FastAPI(title="pepe-tts-tools", version="0.2.0", lifespan=lifespan)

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
    piper = [VoiceInfo(**v) for v in piper_engine.list_voices()]
    return VoicesResponse(piper=piper, espeak=espeak)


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
    except (TTSError, piper_engine.PiperError) as e:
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
