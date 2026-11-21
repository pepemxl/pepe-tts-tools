"""Automatic translation for multi-language synthesis (Claude API).

One request translates a text into every target language at once, using
structured outputs so the response is always valid JSON. Translations
are written *to be spoken*: natural phrasing in the target language,
symbols and abbreviations spelled out when a TTS voice would stumble.

Credentials come from the environment (`ANTHROPIC_API_KEY`, or any
other source the Anthropic SDK resolves). Configuration:

- `TRANSLATE_MODEL`  (default `claude-opus-5-5`)
- `TRANSLATE_EFFORT` (default `low` — translation of short texts doesn't
  need deep reasoning; raise to `medium`/`high` for long or tricky texts)
"""
from __future__ import annotations

import json
import logging
import os
from collections import OrderedDict

import anthropic

log = logging.getLogger("translate")

MODEL = os.environ.get("TRANSLATE_MODEL", "claude-opus-5-5")
EFFORT = os.environ.get("TRANSLATE_EFFORT", "low")
MAX_TEXT_CHARS = 5000

# How each XTTS language code should be written. Spanish defaults to the
# Mexican variant (the voice owner's), overridable per request via `style`.
LANGUAGE_NAMES: dict[str, str] = {
    "es": "Spanish (Mexican Spanish, es-MX)",
    "en": "English (American English)",
    "fr": "French",
    "de": "German",
    "it": "Italian",
    "pt": "Portuguese (Brazilian Portuguese)",
    "pl": "Polish",
    "tr": "Turkish",
    "ru": "Russian",
    "nl": "Dutch",
    "cs": "Czech",
    "ar": "Arabic (Modern Standard Arabic)",
    "zh-cn": "Chinese (Simplified, Mandarin)",
    "hu": "Hungarian",
    "ko": "Korean",
    "ja": "Japanese",
    "hi": "Hindi (Devanagari script)",
}

SYSTEM_PROMPT = """\
You translate short texts that will be read aloud by a text-to-speech voice \
cloned from the author's own voice. For each requested target language, write \
what a fluent native speaker would naturally say, keeping the meaning, tone, \
register and intent of the original. The output is spoken, not displayed, so:
- spell out symbols, units and abbreviations the way they would be said \
(e.g. "%" → the word for percent, "km/h" → the spoken form) when a voice could \
misread them; keep common numbers as digits;
- keep proper nouns, brand names and people's names unchanged unless the \
target language has a well-established form;
- do not add explanations, quotes, notes or transliterations — only the text \
to be spoken.
If the source text is already in a target language, return it unchanged for \
that language (fix nothing). Detect the source language yourself when it is \
not given, and report it as one of the provided language codes, or "other".\
"""


class TranslationError(RuntimeError):
    pass


class TranslationUnavailable(TranslationError):
    """No credentials configured — the feature is off, not broken."""


_client: anthropic.AsyncAnthropic | None = None
_cache: OrderedDict[tuple, dict] = OrderedDict()
_CACHE_MAX = 256


def is_configured() -> bool:
    """Best-effort check used by the UI to show/hide the translate controls."""
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


def info() -> dict:
    return {"available": is_configured(), "provider": "anthropic", "model": MODEL}


def _get_client() -> anthropic.AsyncAnthropic:
    global _client
    if _client is None:
        _client = anthropic.AsyncAnthropic()
    return _client


def _schema(targets: list[str]) -> dict:
    return {
        "type": "object",
        "properties": {
            "source_language": {"type": "string", "enum": [*LANGUAGE_NAMES, "other"]},
            "translations": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "language": {"type": "string", "enum": targets},
                        "text": {"type": "string"},
                    },
                    "required": ["language", "text"],
                    "additionalProperties": False,
                },
            },
        },
        "required": ["source_language", "translations"],
        "additionalProperties": False,
    }


def _prompt(text: str, source: str | None, targets: list[str], style: str | None) -> str:
    lines = ["Target languages (code: language):"]
    lines += [f"- {code}: {LANGUAGE_NAMES[code]}" for code in targets]
    lines.append(
        f"Source language: {source}: {LANGUAGE_NAMES[source]}" if source
        else "Source language: detect it."
    )
    if style:
        lines.append(f"Style / tone instructions from the author: {style}")
    lines.append("Return exactly one translation per target language.")
    lines.append(f"\n<text>\n{text}\n</text>")
    return "\n".join(lines)


async def translate(
    text: str,
    targets: list[str],
    source: str | None = None,
    style: str | None = None,
) -> dict:
    """Translate `text` into each target language.

    Returns `{"source_language": str, "translations": {code: text}}`.
    """
    text = text.strip()
    if not text:
        raise TranslationError("text is empty")
    if len(text) > MAX_TEXT_CHARS:
        raise TranslationError(f"text too long ({len(text)} > {MAX_TEXT_CHARS} characters)")
    unknown = [t for t in [*targets, *([source] if source else [])] if t not in LANGUAGE_NAMES]
    if unknown:
        raise TranslationError(f"unsupported language(s): {', '.join(unknown)}")
    targets = list(dict.fromkeys(targets))  # dedupe, keep order
    if not targets:
        raise TranslationError("no target languages")

    style = (style or "").strip() or None
    key = (text, tuple(targets), source, style, MODEL)
    if key in _cache:
        _cache.move_to_end(key)
        return _cache[key]

    try:
        response = await _get_client().beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            system=SYSTEM_PROMPT,
            messages=[{"role": "user", "content": _prompt(text, source, targets, style)}],
            output_config={
                "effort": EFFORT,
                "format": {"type": "json_schema", "schema": _schema(targets)},
            },
            # On a safety decline, let the API re-run on its recommended model.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    except anthropic.AuthenticationError as e:
        raise TranslationUnavailable(
            "Anthropic credentials are missing or invalid — set ANTHROPIC_API_KEY for the backend"
        ) from e
    except anthropic.RateLimitError as e:
        raise TranslationError("translation rate-limited, try again in a moment") from e
    except anthropic.APIStatusError as e:
        raise TranslationError(f"translation API error {e.status_code}: {e.message}") from e
    except anthropic.APIConnectionError as e:
        raise TranslationError("could not reach the translation API (network)") from e
    except TypeError as e:  # no credentials at all: the SDK refuses to build headers
        if "api_key" in str(e) or "auth" in str(e).lower():
            raise TranslationUnavailable(
                "Anthropic credentials are not configured — set ANTHROPIC_API_KEY for the backend"
            ) from e
        raise

    if response.stop_reason == "refusal":
        raise TranslationError("the model declined to translate this text")
    if response.stop_reason == "max_tokens":
        raise TranslationError("translation was cut off — try a shorter text")

    raw = next((b.text for b in response.content if b.type == "text"), None)
    if raw is None:
        raise TranslationError("empty translation response")
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        raise TranslationError(f"invalid translation response: {e}") from e

    translations = {t["language"]: t["text"].strip() for t in data["translations"]}
    missing = [t for t in targets if t not in translations]
    if missing:
        raise TranslationError(f"no translation returned for: {', '.join(missing)}")

    result = {
        "source_language": data["source_language"],
        "translations": {t: translations[t] for t in targets},
    }
    log.info("translated %d chars → %s (%s)", len(text), ",".join(targets), response.model)
    _cache[key] = result
    if len(_cache) > _CACHE_MAX:
        _cache.popitem(last=False)
    return result
