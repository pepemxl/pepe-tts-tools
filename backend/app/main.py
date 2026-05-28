import io
import logging

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from .models import (
    PhonemizeRequest,
    PhonemizeResponse,
    SynthesisRequest,
    VoiceInfo,
)
from .tts import TTSError, list_voices, phonemize, synthesize

log = logging.getLogger("tts")
logging.basicConfig(level=logging.INFO)

app = FastAPI(title="pepe-tts-tools", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

MIME_TYPES = {
    "wav": "audio/wav",
    "flac": "audio/flac",
    "ogg": "audio/ogg",
    "webm": "audio/webm",
}


@app.get("/api/health")
async def health() -> dict:
    return {"status": "ok"}


@app.get("/api/voices", response_model=list[VoiceInfo])
async def voices() -> list[VoiceInfo]:
    try:
        return [VoiceInfo(**v) for v in await list_voices()]
    except TTSError as e:
        raise HTTPException(500, str(e))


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
    except TTSError as e:
        log.exception("synthesis failed")
        raise HTTPException(500, str(e))

    mime = MIME_TYPES[req.format]
    return StreamingResponse(
        io.BytesIO(audio),
        media_type=mime,
        headers={
            "Content-Disposition": f'attachment; filename="speech.{req.format}"',
            "Content-Length": str(len(audio)),
        },
    )
