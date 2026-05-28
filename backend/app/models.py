from typing import Literal
from pydantic import BaseModel, Field

AudioFormat = Literal["wav", "flac", "webm", "ogg"]
PhonemeAlphabet = Literal["ipa", "kirshenbaum", "espeak", "respell"]
Engine = Literal["piper", "espeak"]


class Annotation(BaseModel):
    """Per-span pronunciation override.

    Interpretation depends on the synthesis engine:
    - `espeak`: `phonemes` is treated as phoneme markup in the chosen
      `alphabet` (IPA / Kirshenbaum / espeak internal) and injected as
      `[[...]]`.
    - `piper`: phoneme markup isn't supported, so `phonemes` is used as a
      literal respelling that replaces `text` in the input. Use the
      `respell` alphabet to make this intent explicit.
    """

    text: str = Field(..., description="The literal substring to replace")
    phonemes: str = Field(..., description="Phonetic transcription or respelling")
    alphabet: PhonemeAlphabet = "ipa"


class SynthesisRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)
    engine: Engine = "piper"
    voice: str = Field(
        "es_MX-ald-medium",
        description="Piper voice filename (without .onnx) or espeak-ng voice code",
    )
    format: AudioFormat = "wav"
    rate: int = Field(175, ge=80, le=450, description="Words per minute (espeak); maps to length_scale for piper")
    pitch: int = Field(50, ge=0, le=99, description="espeak only")
    volume: int = Field(100, ge=0, le=200, description="espeak only")
    ssml: bool = Field(False, description="espeak only: interpret text as SSML")
    annotations: list[Annotation] = Field(default_factory=list)


class VoiceInfo(BaseModel):
    code: str
    language: str
    name: str


class VoicesResponse(BaseModel):
    piper: list[VoiceInfo]
    espeak: list[VoiceInfo]


class PhonemizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)
    voice: str = "en"
    alphabet: PhonemeAlphabet = "ipa"


class PhonemizeResponse(BaseModel):
    phonemes: str
    alphabet: PhonemeAlphabet
