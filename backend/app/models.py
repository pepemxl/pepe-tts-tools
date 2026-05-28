from typing import Literal, Optional
from pydantic import BaseModel, Field

AudioFormat = Literal["wav", "flac", "webm", "ogg"]
PhonemeAlphabet = Literal["ipa", "kirshenbaum", "espeak"]


class Annotation(BaseModel):
    """A span of text that should be pronounced using explicit phonemes.

    `phonemes` is the phonetic transcription. Interpretation depends on
    `alphabet` — IPA (e.g. /təˈmɑːtoʊ/), Kirshenbaum ASCII, or espeak's
    internal phoneme set.
    """

    text: str = Field(..., description="The literal substring to replace")
    phonemes: str = Field(..., description="Phonetic transcription")
    alphabet: PhonemeAlphabet = "ipa"


class SynthesisRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)
    voice: str = Field("en", description="espeak-ng voice/language code")
    format: AudioFormat = "wav"
    rate: int = Field(175, ge=80, le=450, description="Words per minute")
    pitch: int = Field(50, ge=0, le=99)
    volume: int = Field(100, ge=0, le=200)
    ssml: bool = Field(False, description="Interpret text as SSML markup")
    annotations: list[Annotation] = Field(
        default_factory=list,
        description="Phoneme overrides applied to substrings before synthesis",
    )


class VoiceInfo(BaseModel):
    code: str
    language: str
    name: str


class PhonemizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=10000)
    voice: str = "en"
    alphabet: PhonemeAlphabet = "ipa"


class PhonemizeResponse(BaseModel):
    phonemes: str
    alphabet: PhonemeAlphabet
