from typing import Literal
from pydantic import BaseModel, Field

AudioFormat = Literal["wav", "flac", "webm", "ogg"]
PhonemeAlphabet = Literal["ipa", "kirshenbaum", "espeak", "respell"]
Engine = Literal["piper", "espeak", "coqui", "profile"]


class Annotation(BaseModel):
    """Per-span pronunciation override.

    - `espeak`: `phonemes` is markup in the chosen alphabet, wrapped in `[[...]]`.
    - `piper` / `coqui`: `phonemes` is a literal respelling that replaces
      `text` in the input.
    """

    text: str = Field(..., description="The literal substring to replace")
    phonemes: str = Field(..., description="Phonetic transcription or respelling")
    alphabet: PhonemeAlphabet = "ipa"


class Modulation(BaseModel):
    """Voice modulation applied with ffmpeg (see `audio_fx`).

    - `stage="post"`: everything is applied to the synthesized audio.
    - `stage="reference"` (profiles only): the pitch/formant shift is baked
      into the cloning reference clips, so XTTS *generates* the modulated
      voice natively (usually more natural for large shifts). Tempo, EQ and
      gain are still applied afterwards.
    """

    pitch_semitones: float = Field(0.0, ge=-12, le=12)
    preserve_formants: bool = Field(True, description="Keep timbre when shifting pitch (needs rubberband)")
    tempo: float = Field(1.0, ge=0.5, le=2.0, description="Speed without changing pitch")
    gain_db: float = Field(0.0, ge=-20, le=20)
    bass_db: float = Field(0.0, ge=-20, le=20)
    treble_db: float = Field(0.0, ge=-20, le=20)
    stage: Literal["post", "reference"] = "post"


class SynthesisRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)
    engine: Engine = "piper"
    voice: str = Field(
        "es_MX-ald-medium",
        description=(
            "Piper: ONNX filename stem in /voices. "
            "espeak: language code (es-mx, en). "
            "coqui: reference clip name in /voices/refs (filename stem). "
            "profile: Voice Studio profile id."
        ),
    )
    language: str = Field(
        "es",
        description="coqui/profile only: ISO language code (es, en, fr, …)",
    )
    format: AudioFormat = "wav"
    rate: int = Field(175, ge=80, le=450, description="wpm (espeak); length_scale for piper; speed for coqui")
    pitch: int = Field(50, ge=0, le=99, description="espeak only")
    volume: int = Field(100, ge=0, le=200, description="espeak only")
    ssml: bool = Field(False, description="espeak only: interpret text as SSML")
    seseo: bool = Field(
        False,
        description="coqui+es only: rewrite ce/ci/z → se/si/s to force Latin American pronunciation",
    )
    annotations: list[Annotation] = Field(default_factory=list)
    temperature: float | None = Field(
        None, ge=0.05, le=1.0,
        description="profile only: XTTS expressiveness override (defaults to the profile's)",
    )
    modulation: Modulation | None = Field(
        None,
        description="Pitch/tempo/EQ post-processing. For `profile`, overrides the profile's saved modulation.",
    )


class VoiceInfo(BaseModel):
    code: str
    language: str
    name: str


class VoicesResponse(BaseModel):
    piper: list[VoiceInfo]
    espeak: list[VoiceInfo]
    coqui: list[VoiceInfo]
    profile: list[VoiceInfo] = Field(default_factory=list)


class PhonemizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)
    voice: str = "en"
    alphabet: PhonemeAlphabet = "ipa"


class PhonemizeResponse(BaseModel):
    phonemes: str
    alphabet: PhonemeAlphabet
