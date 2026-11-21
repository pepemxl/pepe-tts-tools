"""Voice Studio HTTP API: profiles, recorded takes, modulation, synthesis."""
from __future__ import annotations

import io
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field

from urllib.parse import quote

from . import audio_fx, coqui_engine, piper_engine, translate, voice_studio
from .models import Annotation, AudioFormat, Modulation, SynthesisRequest
from .tts import TTSError, synthesize

router = APIRouter(prefix="/api")

MAX_TAKE_BYTES = 25 * 1024 * 1024
MIME_TYPES = {"wav": "audio/wav", "flac": "audio/flac", "ogg": "audio/ogg", "webm": "audio/webm"}
EXT_BY_MIME = {
    "audio/webm": ".webm", "audio/ogg": ".ogg", "audio/wav": ".wav", "audio/x-wav": ".wav",
    "audio/flac": ".flac", "audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/aac": ".aac",
}


def _audio_response(data: bytes, fmt: str, filename: str,
                    extra_headers: dict[str, str] | None = None) -> StreamingResponse:
    return StreamingResponse(
        io.BytesIO(data),
        media_type=MIME_TYPES[fmt],
        headers={
            "Content-Disposition": f'inline; filename="{filename}.{fmt}"',
            "Content-Length": str(len(data)),
            **(extra_headers or {}),
        },
    )


def _err(e: Exception) -> HTTPException:
    if isinstance(e, voice_studio.ProfileNotFound):
        return HTTPException(404, str(e))
    if isinstance(e, translate.TranslationUnavailable):
        return HTTPException(503, str(e))
    if isinstance(e, (voice_studio.ProfileError, coqui_engine.CoquiError,
                      translate.TranslationError)):
        return HTTPException(400, str(e))
    return HTTPException(500, str(e))


@router.get("/studio/info")
async def studio_info() -> dict:
    """Languages, recording prompts, sample texts and modulation presets."""
    return {
        **voice_studio.studio_info(coqui_engine.SUPPORTED_LANGUAGES),
        "translation": translate.info(),
    }


class TranslateRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=translate.MAX_TEXT_CHARS)
    target_languages: list[str] = Field(..., min_length=1)
    source_language: str | None = Field(None, description="Omit to auto-detect")
    style: str | None = Field(None, max_length=500, description="Tone hints, e.g. 'informal, para niños'")


@router.post("/translate")
async def translate_text(req: TranslateRequest) -> dict:
    """Translate one text into several languages (written to be spoken)."""
    try:
        return await translate.translate(req.text, req.target_languages,
                                         req.source_language, req.style)
    except translate.TranslationError as e:
        raise _err(e)


# ---------------------------------------------------------------- profiles

@router.get("/profiles")
async def list_profiles() -> list[dict]:
    return [voice_studio.profile_json(p) for p in voice_studio.list_profiles()]


@router.post("/profiles")
async def create_profile(req: voice_studio.ProfileCreate) -> dict:
    return voice_studio.profile_json(voice_studio.create_profile(req))


@router.get("/profiles/{profile_id}")
async def get_profile(profile_id: str) -> dict:
    try:
        return voice_studio.profile_json(voice_studio.get_profile(profile_id))
    except voice_studio.ProfileError as e:
        raise _err(e)


@router.patch("/profiles/{profile_id}")
async def update_profile(profile_id: str, req: voice_studio.ProfileUpdate) -> dict:
    try:
        return voice_studio.profile_json(voice_studio.update_profile(profile_id, req))
    except voice_studio.ProfileError as e:
        raise _err(e)


@router.delete("/profiles/{profile_id}")
async def delete_profile(profile_id: str) -> dict:
    try:
        voice_studio.delete_profile(profile_id)
    except voice_studio.ProfileError as e:
        raise _err(e)
    return {"deleted": profile_id}


# ------------------------------------------------------------------- takes

@router.post("/profiles/{profile_id}/takes")
async def add_take(
    profile_id: str,
    file: UploadFile = File(...),
    prompt: str = Form(""),
    language: str = Form(""),
) -> dict:
    """Upload a recorded take (any format). It is trimmed, normalized and stored."""
    data = await file.read()
    if not data:
        raise HTTPException(400, "empty upload")
    if len(data) > MAX_TAKE_BYTES:
        raise HTTPException(413, f"file exceeds {MAX_TAKE_BYTES} bytes")
    suffix = Path(file.filename or "").suffix.lower() or EXT_BY_MIME.get(
        (file.content_type or "").split(";")[0].strip().lower(), ".bin"
    )
    try:
        await voice_studio.add_take(profile_id, data, suffix, prompt, language)
        return voice_studio.profile_json(voice_studio.get_profile(profile_id))
    except voice_studio.ProfileError as e:
        raise _err(e)


@router.get("/profiles/{profile_id}/takes/{take_id}/audio")
async def take_audio(profile_id: str, take_id: str) -> FileResponse:
    try:
        path = voice_studio.take_path(profile_id, take_id)
    except voice_studio.ProfileError as e:
        raise _err(e)
    return FileResponse(path, media_type="audio/wav")


@router.delete("/profiles/{profile_id}/takes/{take_id}")
async def delete_take(profile_id: str, take_id: str) -> dict:
    try:
        return voice_studio.profile_json(voice_studio.delete_take(profile_id, take_id))
    except voice_studio.ProfileError as e:
        raise _err(e)


@router.post("/profiles/{profile_id}/takes/{take_id}/preview")
async def preview_take(profile_id: str, take_id: str, mod: Modulation) -> StreamingResponse:
    """Apply a modulation to a recorded take — instant preview, no XTTS."""
    try:
        path = voice_studio.take_path(profile_id, take_id)
        out = await audio_fx.modulate(path.read_bytes(), mod, "wav")
    except (voice_studio.ProfileError, audio_fx.AudioFxError) as e:
        raise _err(e)
    return _audio_response(out, "wav", f"{take_id}-preview")


# --------------------------------------------------------------- synthesis

class ProfileSynthesisRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)
    language: str | None = Field(None, description="Defaults to the profile language")
    format: AudioFormat = "wav"
    rate: int = Field(175, ge=80, le=450)
    seseo: bool = False
    annotations: list[Annotation] = Field(default_factory=list)
    temperature: float | None = Field(None, ge=0.05, le=1.0, description="Override the saved expressiveness")
    modulation: Modulation | None = Field(None, description="Override the saved modulation")
    translate: bool = Field(False, description="Translate `text` into `language` before speaking")
    source_language: str | None = Field(None, description="With translate: source language (auto if omitted)")
    style: str | None = Field(None, max_length=500, description="With translate: tone hints")


@router.post("/profiles/{profile_id}/synthesize")
async def synthesize_profile(profile_id: str, req: ProfileSynthesisRequest) -> StreamingResponse:
    try:
        profile = voice_studio.get_profile(profile_id)
        language = req.language or profile.language
        text, headers = req.text, {}
        if req.translate:
            result = await translate.translate(req.text, [language], req.source_language, req.style)
            text = result["translations"][language]
            # Let API clients see what was actually spoken.
            headers = {
                "X-Spoken-Text": quote(text),
                "X-Source-Language": result["source_language"],
                "Access-Control-Expose-Headers": "X-Spoken-Text, X-Source-Language",
            }
        audio = await synthesize(SynthesisRequest(
            text=text,
            engine="profile",
            voice=profile_id,
            language=language,
            format=req.format,
            rate=req.rate,
            seseo=req.seseo,
            annotations=req.annotations,
            temperature=req.temperature,
            modulation=req.modulation,
        ))
    except (voice_studio.ProfileError, coqui_engine.CoquiError, piper_engine.PiperError,
            audio_fx.AudioFxError, TTSError, translate.TranslationError) as e:
        raise _err(e)
    return _audio_response(audio, req.format, f"{profile_id}-{language}", headers)
