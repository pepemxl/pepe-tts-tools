"""Batch synthesis of asset files.

Reads pronunciation/word assets from `DATA_DIR/assets` (default
`/data/assets`) and writes audio + a manifest to
`DATA_DIR/output/assets/<asset_stem>/`.

Asset file shape (JSON; CSV/TSV also supported):

```json
{
  "defaults": {
    "engine": "espeak", "voice": "es-mx", "format": "wav",
    "alphabet": "ipa", "rate": 175
  },
  "items": [
    { "word": "tomate", "phonemes": "toˈmate" },
    { "id": "greeting", "text": "Hola mundo" }
  ]
}
```

A bare JSON list (no `defaults`) is also accepted: `[{...}, {...}]`.

Each item generates `<id_or_slug(word)>.<format>` plus a single
`manifest.json` summarizing what was produced. `id` lets you control
the output filename; otherwise we slugify `word` or `text`.
"""
from __future__ import annotations

import asyncio
import csv
import json
import logging
import os
import re
import sys
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from .models import Annotation, SynthesisRequest
from .tts import synthesize

log = logging.getLogger("batch")

DATA_DIR = Path(os.environ.get("DATA_DIR", "/data"))
INPUT_DIR = DATA_DIR / "assets"
OUTPUT_DIR = DATA_DIR / "output" / "assets"

_SLUG_RE = re.compile(r"[^a-zA-Z0-9_-]+")
_REQ_FIELDS = set(SynthesisRequest.model_fields.keys())


class ItemResult(BaseModel):
    id: str
    path: str
    ok: bool
    error: str | None = None


class BatchResult(BaseModel):
    asset: str
    output_dir: str
    total: int
    ok: int
    failed: int
    items: list[ItemResult]


def _slug(s: str, max_len: int = 64) -> str:
    cleaned = _SLUG_RE.sub("_", s).strip("_")
    return cleaned[:max_len] or "item"


def _coerce(raw: dict) -> dict:
    """Drop commentary keys and normalize types from CSV parsing."""
    out: dict[str, Any] = {}
    for k, v in raw.items():
        if k.startswith("_") or v in (None, ""):
            continue
        # CSV gives strings — coerce numeric/bool fields.
        if k in {"rate", "pitch", "volume"} and isinstance(v, str):
            try:
                v = int(v)
            except ValueError:
                pass
        elif k == "ssml" and isinstance(v, str):
            v = v.lower() in {"1", "true", "yes"}
        out[k] = v
    return out


def _build_request(defaults: dict, raw: dict) -> tuple[str, SynthesisRequest]:
    """Merge defaults with an item and produce (output_id, SynthesisRequest)."""
    defaults = _coerce(defaults)
    raw = _coerce(raw)
    merged: dict[str, Any] = {**defaults, **raw}

    word = merged.pop("word", None)
    phonemes = merged.pop("phonemes", None)
    alphabet = merged.pop("alphabet", "ipa")
    item_id = merged.pop("id", None)

    if not merged.get("text"):
        if not word:
            raise ValueError(f"item needs 'word' or 'text': {raw}")
        merged["text"] = word

    # Shorthand: word + phonemes implies a single annotation overriding `word`.
    if word and phonemes and "annotations" not in merged:
        merged["annotations"] = [
            Annotation(text=word, phonemes=phonemes, alphabet=alphabet).model_dump()
        ]

    filtered = {k: v for k, v in merged.items() if k in _REQ_FIELDS}
    req = SynthesisRequest(**filtered)
    output_id = _slug(item_id or word or merged["text"])
    return output_id, req


def _load(path: Path) -> tuple[dict, list[dict]]:
    """Return (defaults, items) for any supported asset format."""
    ext = path.suffix.lower()
    if ext == ".json":
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return {}, data
        if not isinstance(data, dict):
            raise ValueError(f"unsupported JSON shape in {path}")
        return data.get("defaults", {}) or {}, data.get("items", []) or []
    if ext in {".csv", ".tsv"}:
        delim = "\t" if ext == ".tsv" else ","
        with path.open(encoding="utf-8", newline="") as f:
            return {}, list(csv.DictReader(f, delimiter=delim))
    raise ValueError(f"unsupported asset extension: {ext}")


async def process_asset(
    asset_path: Path,
    output_root: Path = OUTPUT_DIR,
    overrides: dict | None = None,
) -> BatchResult:
    defaults, items = _load(asset_path)
    if overrides is not None:
        # Replace the asset's defaults entirely. Per-item overrides still win
        # because they're merged on top inside _build_request.
        defaults = overrides
    out_dir = output_root / asset_path.stem
    out_dir.mkdir(parents=True, exist_ok=True)

    results: list[ItemResult] = []
    for raw in items:
        try:
            output_id, req = _build_request(defaults, raw)
        except Exception as e:
            results.append(ItemResult(id="?", path="", ok=False, error=f"parse: {e}"))
            log.warning("parse error in %s: %s", asset_path.name, e)
            continue

        out_path = out_dir / f"{output_id}.{req.format}"
        try:
            audio = await synthesize(req)
            out_path.write_bytes(audio)
            results.append(ItemResult(id=output_id, path=str(out_path), ok=True))
            log.info("[%s] %s -> %s", asset_path.stem, output_id, out_path.name)
        except Exception as e:
            results.append(ItemResult(id=output_id, path=str(out_path), ok=False, error=str(e)))
            log.warning("[%s] %s FAILED: %s", asset_path.stem, output_id, e)

    manifest = BatchResult(
        asset=str(asset_path),
        output_dir=str(out_dir),
        total=len(results),
        ok=sum(1 for r in results if r.ok),
        failed=sum(1 for r in results if not r.ok),
        items=results,
    )
    (out_dir / "manifest.json").write_text(
        manifest.model_dump_json(indent=2), encoding="utf-8"
    )
    return manifest


async def process_dir(
    input_dir: Path = INPUT_DIR,
    output_root: Path = OUTPUT_DIR,
    overrides: dict | None = None,
) -> list[BatchResult]:
    if not input_dir.exists():
        log.warning("no input dir at %s", input_dir)
        return []
    paths = sorted(p for p in input_dir.iterdir() if p.suffix.lower() in {".json", ".csv", ".tsv"})
    return [await process_asset(p, output_root, overrides) for p in paths]


def resolve_safe(path_arg: str, base: Path = INPUT_DIR) -> Path:
    """Resolve a user-supplied path, refusing escapes outside `base`."""
    p = Path(path_arg)
    if not p.is_absolute():
        p = base / p
    p = p.resolve()
    base_resolved = base.resolve()
    if base_resolved not in p.parents and p != base_resolved:
        raise ValueError(f"path {path_arg!r} escapes {base}")
    return p


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    args = sys.argv[1:]

    async def _run() -> list[BatchResult]:
        if not args:
            return await process_dir()
        out: list[BatchResult] = []
        for arg in args:
            p = resolve_safe(arg)
            if p.is_dir():
                out.extend(await process_dir(p))
            else:
                out.append(await process_asset(p))
        return out

    results = asyncio.run(_run())
    for r in results:
        print(f"{r.asset}: {r.ok}/{r.total} ok, {r.failed} failed -> {r.output_dir}")
    if any(r.failed for r in results):
        sys.exit(1)


if __name__ == "__main__":
    main()
