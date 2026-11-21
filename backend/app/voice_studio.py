"""Voice Studio: persistent voice profiles built from recorded takes.

A profile is the unit you synthesize with (`engine="profile"`), similar
to a "voice" in ElevenLabs: several recorded takes (XTTS averages them
for a more robust clone), a saved modulation (pitch, formants, tempo,
EQ) and generation settings.

Layout on disk (host: `LOCAL_DATA/profiles/`):

    profiles/<id>/profile.json
    profiles/<id>/takes/<take_id>.wav      # normalized mono 22.05 kHz
    profiles/<id>/cache/<hash>_<take>.wav  # pitch-shifted refs (stage=reference)
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock

from pydantic import BaseModel, Field

from . import audio_fx
from .models import Modulation

DATA_DIR = Path(os.environ.get("DATA_DIR", "/data"))
PROFILES_DIR = DATA_DIR / "profiles"

MIN_TAKE_SECONDS = 1.5
MAX_TAKE_SECONDS = 120.0
RECOMMENDED_TOTAL_SECONDS = (30.0, 90.0)

_ID_RE = re.compile(r"[^a-z0-9_-]+")
_lock = Lock()


class ProfileError(RuntimeError):
    pass


class ProfileNotFound(ProfileError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class Take(BaseModel):
    id: str
    duration_sec: float
    prompt: str | None = None
    language: str | None = None
    created_at: str = Field(default_factory=_now)


class VoiceProfile(BaseModel):
    id: str
    name: str
    description: str = ""
    language: str = Field("es", description="Default synthesis language")
    seseo: bool = Field(True, description="Spanish: force Latin American /s/ for ce/ci/z")
    temperature: float = Field(0.75, ge=0.05, le=1.0, description="XTTS expressiveness")
    modulation: Modulation = Field(default_factory=Modulation)
    takes: list[Take] = Field(default_factory=list)
    created_at: str = Field(default_factory=_now)
    updated_at: str = Field(default_factory=_now)

    @property
    def total_seconds(self) -> float:
        return round(sum(t.duration_sec for t in self.takes), 2)


class ProfileCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    description: str = ""
    language: str = "es"


class ProfileUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=80)
    description: str | None = None
    language: str | None = None
    seseo: bool | None = None
    temperature: float | None = Field(None, ge=0.05, le=1.0)
    modulation: Modulation | None = None


# ---------------------------------------------------------------- storage

def _slug(name: str) -> str:
    return _ID_RE.sub("-", name.lower()).strip("-")[:48] or "voz"


def _dir(profile_id: str) -> Path:
    if not profile_id or _ID_RE.search(profile_id):
        raise ProfileNotFound(f"invalid profile id: {profile_id!r}")
    return PROFILES_DIR / profile_id


def _save(profile: VoiceProfile) -> VoiceProfile:
    profile.updated_at = _now()
    d = _dir(profile.id)
    d.mkdir(parents=True, exist_ok=True)
    tmp = d / "profile.json.tmp"
    tmp.write_text(profile.model_dump_json(indent=2), encoding="utf-8")
    tmp.replace(d / "profile.json")
    return profile


def get_profile(profile_id: str) -> VoiceProfile:
    path = _dir(profile_id) / "profile.json"
    if not path.exists():
        raise ProfileNotFound(f"profile not found: {profile_id}")
    return VoiceProfile.model_validate_json(path.read_text(encoding="utf-8"))


def list_profiles() -> list[VoiceProfile]:
    if not PROFILES_DIR.exists():
        return []
    out: list[VoiceProfile] = []
    for f in sorted(PROFILES_DIR.glob("*/profile.json")):
        try:
            out.append(VoiceProfile.model_validate_json(f.read_text(encoding="utf-8")))
        except (ValueError, OSError):
            continue
    return out


def create_profile(req: ProfileCreate) -> VoiceProfile:
    with _lock:
        base = _slug(req.name)
        pid, n = base, 2
        while (PROFILES_DIR / pid).exists():
            pid, n = f"{base}-{n}", n + 1
        profile = VoiceProfile(id=pid, name=req.name, description=req.description,
                               language=req.language)
        (PROFILES_DIR / pid / "takes").mkdir(parents=True, exist_ok=True)
        return _save(profile)


def update_profile(profile_id: str, req: ProfileUpdate) -> VoiceProfile:
    with _lock:
        profile = get_profile(profile_id)
        for k, v in req.model_dump(exclude_unset=True).items():
            if v is not None:
                setattr(profile, k, Modulation(**v) if k == "modulation" else v)
        return _save(profile)


def delete_profile(profile_id: str) -> None:
    d = _dir(profile_id)
    if not (d / "profile.json").exists():
        raise ProfileNotFound(f"profile not found: {profile_id}")
    shutil.rmtree(d)


# ------------------------------------------------------------------ takes

def take_path(profile_id: str, take_id: str) -> Path:
    if not re.fullmatch(r"[a-f0-9]{12}", take_id):
        raise ProfileNotFound(f"invalid take id: {take_id!r}")
    p = _dir(profile_id) / "takes" / f"{take_id}.wav"
    if not p.exists():
        raise ProfileNotFound(f"take not found: {take_id}")
    return p


async def add_take(profile_id: str, data: bytes, suffix: str,
                   prompt: str | None, language: str | None) -> Take:
    """Normalize an uploaded/recorded clip and append it to the profile."""
    get_profile(profile_id)  # 404 early
    takes_dir = _dir(profile_id) / "takes"
    takes_dir.mkdir(parents=True, exist_ok=True)
    take_id = uuid.uuid4().hex[:12]
    dst = takes_dir / f"{take_id}.wav"

    with tempfile.NamedTemporaryFile(suffix=suffix or ".bin", delete=False) as tmp:
        tmp.write(data)
        src = Path(tmp.name)
    try:
        duration = await audio_fx.normalize_take(src, dst)
    except audio_fx.AudioFxError as e:
        dst.unlink(missing_ok=True)
        raise ProfileError(f"could not decode audio: {e}") from e
    finally:
        src.unlink(missing_ok=True)

    if duration < MIN_TAKE_SECONDS:
        dst.unlink(missing_ok=True)
        raise ProfileError(
            f"take too short after trimming silence ({duration:.1f}s < {MIN_TAKE_SECONDS}s) — "
            "check the microphone level"
        )
    if duration > MAX_TAKE_SECONDS:
        dst.unlink(missing_ok=True)
        raise ProfileError(f"take too long ({duration:.0f}s > {MAX_TAKE_SECONDS:.0f}s)")

    take = Take(id=take_id, duration_sec=round(duration, 2), prompt=prompt or None,
                language=language or None)
    with _lock:
        profile = get_profile(profile_id)
        profile.takes.append(take)
        _save(profile)
    return take


def delete_take(profile_id: str, take_id: str) -> VoiceProfile:
    path = take_path(profile_id, take_id)
    with _lock:
        profile = get_profile(profile_id)
        profile.takes = [t for t in profile.takes if t.id != take_id]
        path.unlink(missing_ok=True)
        for cached in (_dir(profile_id) / "cache").glob(f"*_{take_id}.wav"):
            cached.unlink(missing_ok=True)
        return _save(profile)


# ------------------------------------------------------------- references

def _pitch_key(mod: Modulation) -> str:
    raw = f"{mod.pitch_semitones:.2f}|{mod.preserve_formants}|{audio_fx.has_rubberband()}"
    return hashlib.sha1(raw.encode()).hexdigest()[:10]


async def reference_paths(profile: VoiceProfile, mod: Modulation) -> list[Path]:
    """Return the clips XTTS should condition on.

    With `stage="reference"` and a pitch shift, each take is shifted once
    and cached, so XTTS clones the *modulated* voice directly.
    """
    takes = [take_path(profile.id, t.id) for t in profile.takes]
    if not takes:
        raise ProfileError(f"profile {profile.id!r} has no recorded takes yet")
    if mod.stage != "reference" or abs(mod.pitch_semitones) < 0.01:
        return takes

    cache_dir = _dir(profile.id) / "cache"
    cache_dir.mkdir(exist_ok=True)
    key = _pitch_key(mod)
    out: list[Path] = []
    for src in takes:
        dst = cache_dir / f"{key}_{src.stem}.wav"
        if not dst.exists():
            shifted = await audio_fx.modulate(src.read_bytes(), mod, "wav", rest=False)
            dst.write_bytes(shifted)
        out.append(dst)
    return out


# --------------------------------------------------------------- prompts

# Phonetically varied sentences with different intonations (statements,
# questions, exclamations) — variety in the takes gives XTTS a richer
# picture of the voice than one long monotone paragraph.
PROMPTS: dict[str, list[str]] = {
    "es": [
        "Hola, me da mucho gusto saludarte. Hoy quiero contarte algo interesante.",
        "¿Sabías que el ajolote puede regenerar casi cualquier parte de su cuerpo?",
        "¡Qué buena noticia! Por fin terminamos el proyecto a tiempo.",
        "El veloz murciélago hindú comía feliz cardillo y kiwi.",
        "La cigüeña tocaba el saxofón detrás del palenque de paja.",
        "Primero, abre la aplicación; después, elige tu voz y presiona el botón verde.",
        "En la ciudad de México llueve casi todas las tardes durante el verano.",
        "Perdón, ¿me podrías repetir la dirección? No alcancé a escucharla bien.",
        "Los números importantes son: uno, dos, tres, cuarenta y cinco, y mil novecientos.",
        "Respira profundo, relájate y lee este texto con tu ritmo natural.",
        "Guillermo y Rocío llegaron tarde porque el tráfico estaba terrible.",
        "Gracias por escucharme. Nos vemos muy pronto, ¡que tengas un excelente día!",
    ],
    "en": [
        "Hello, it's great to meet you. Today I want to tell you something interesting.",
        "Did you know that octopuses have three hearts and blue blood?",
        "What wonderful news! We finally finished the project on time.",
        "The quick brown fox jumps over the lazy dog.",
        "First, open the app; then choose your voice and press the green button.",
        "Sorry, could you repeat the address? I didn't quite catch it.",
        "The important numbers are one, two, three, forty-five, and nineteen hundred.",
        "Thank you for listening. See you very soon, and have an excellent day!",
    ],
}

# Short demo line per XTTS language, so the generator starts with
# something sensible for every language you add.
SAMPLE_TEXTS: dict[str, str] = {
    "es": "Hola, esta es mi voz clonada hablando en español.",
    "en": "Hello, this is my cloned voice speaking English.",
    "fr": "Bonjour, c'est ma voix clonée qui parle français.",
    "de": "Hallo, das ist meine geklonte Stimme, die Deutsch spricht.",
    "it": "Ciao, questa è la mia voce clonata che parla italiano.",
    "pt": "Olá, esta é a minha voz clonada falando português.",
    "pl": "Cześć, to jest mój sklonowany głos mówiący po polsku.",
    "tr": "Merhaba, bu benim Türkçe konuşan klonlanmış sesim.",
    "ru": "Привет, это мой клонированный голос, говорящий по-русски.",
    "nl": "Hallo, dit is mijn gekloonde stem die Nederlands spreekt.",
    "cs": "Ahoj, toto je můj klonovaný hlas, který mluví česky.",
    "ar": "مرحبا، هذا صوتي المستنسخ يتحدث باللغة العربية.",
    "zh-cn": "你好，这是我克隆的声音在说中文。",
    "hu": "Szia, ez az én klónozott hangom, amely magyarul beszél.",
    "ko": "안녕하세요, 이것은 한국어로 말하는 제 복제된 목소리입니다.",
    "ja": "こんにちは、これは日本語を話す私のクローン音声です。",
    "hi": "नमस्ते, यह मेरी क्लोन की हुई आवाज़ है जो हिंदी बोल रही है।",
}

# Starting points for the modulation sliders.
PRESETS: dict[str, dict] = {
    "natural": {},
    "grave": {"pitch_semitones": -3, "bass_db": 3},
    "agudo": {"pitch_semitones": 3, "treble_db": 2},
    "narrador": {"pitch_semitones": -1.5, "tempo": 0.92, "bass_db": 4, "treble_db": 1.5},
    "radio": {"pitch_semitones": -1, "bass_db": 5, "treble_db": 3, "gain_db": 2},
    "energico": {"pitch_semitones": 1.5, "tempo": 1.08, "treble_db": 2.5},
}


def studio_info(languages: list[str]) -> dict:
    return {
        "languages": languages,
        "prompts": PROMPTS,
        "sample_texts": SAMPLE_TEXTS,
        "presets": {k: Modulation(**v).model_dump() for k, v in PRESETS.items()},
        "rubberband": audio_fx.has_rubberband(),
        "recommended_total_seconds": list(RECOMMENDED_TOTAL_SECONDS),
        "min_take_seconds": MIN_TAKE_SECONDS,
    }


def profile_json(profile: VoiceProfile) -> dict:
    data = json.loads(profile.model_dump_json())
    data["total_seconds"] = profile.total_seconds
    return data
