# pepe-tts-tools

Containerized text-to-speech app with phoneme-level pronunciation control.

- **Frontend**: Vite + React (TypeScript)
- **Backend**: FastAPI
- **Engines**:
  - [Piper](https://github.com/rhasspy/piper) — neural, natural-sounding (default). Ships with `es_MX-ald-medium` (Mexican Spanish) and `en_US-amy-medium`.
  - [espeak-ng](https://github.com/espeak-ng/espeak-ng) — formant synth with first-class phoneme markup and SSML, used when you need fine-grained pronunciation control or auto IPA generation.
- **Output formats**: `wav`, `flac`, `ogg`, `webm`
- **Annotations**: per-span pronunciation overrides — respellings for Piper, IPA / Kirshenbaum / internal phonemes for espeak.

## Quick start

```bash
docker compose up --build
```

Then open <http://localhost:10002>. The FastAPI docs are at <http://localhost:10001/docs>.

The first build downloads the bundled Piper voices (~130 MB total) from Hugging Face into the image.

## Architecture

```
┌──────────────────┐         ┌──────────────────────────────┐
│  Vite + React    │ ──HTTP─▶│  FastAPI                     │
│  (host :10002)   │         │  (host :10001)               │
└──────────────────┘         │   ├─ piper (onnxruntime)     │
                             │   ├─ espeak-ng (subprocess)  │
                             │   └─ ffmpeg (transcoding)    │
                             └──────────────────────────────┘
```

Both engines emit WAV; ffmpeg transcodes to flac (lossless), ogg/vorbis, or webm/opus.

## API

### `POST /api/synthesize`

```json
{
  "text": "Hola, soy una voz mexicana.",
  "engine": "piper",
  "voice": "es_MX-ald-medium",
  "format": "ogg",
  "rate": 175,
  "pitch": 50,
  "volume": 100,
  "ssml": false,
  "annotations": [
    { "text": "wifi", "phonemes": "uifi", "alphabet": "respell" }
  ]
}
```

Returns an audio stream with the requested MIME type.

- `engine`: `"piper"` (default, neural) or `"espeak"` (phoneme/SSML control).
- `voice`:
  - For Piper: an ONNX filename stem found in the container's `/voices` dir (`es_MX-ald-medium`, `en_US-amy-medium`).
  - For espeak: a language code (`es-mx`, `en`, …). `GET /api/voices` lists all of them.
- `rate`: words-per-minute for espeak; for Piper it's mapped to `length_scale = 175 / rate` (higher rate = faster speech).
- `pitch`, `volume`, `ssml`: espeak-only.

### `POST /api/phonemize`

Returns the IPA / Kirshenbaum transcription of a string (always via espeak-ng).
Useful for pre-filling annotations from the UI.

```json
{ "text": "México", "voice": "es-mx", "alphabet": "ipa" }
```

### `GET /api/voices`

Returns both engines' voice catalogs:

```json
{
  "piper":  [{ "code": "es_MX-ald-medium", "language": "es_MX", "name": "es_MX-ald-medium" }, …],
  "espeak": [{ "code": "es-mx", "language": "es-mx", "name": "es-mx" }, …]
}
```

## Annotation model

Each annotation is a `{text, phonemes, alphabet}` triple. The interpretation depends on the engine:

| Engine | What `phonemes` means | Example |
| --- | --- | --- |
| `piper` | Literal respelling — `text` is substituted with `phonemes` before synthesis. The model phonemizes the substituted text normally. | `{"text": "tweet", "phonemes": "tuit", "alphabet": "respell"}` |
| `espeak` | Phoneme transcription wrapped in `[[…]]` markup. | `{"text": "tomato", "phonemes": "təˈmɑːtoʊ", "alphabet": "ipa"}` |

Substitutions are applied longest-match-first so overlapping spans resolve deterministically. If you'd rather use full SSML, switch the engine to `espeak`, set `ssml: true`, and embed `<phoneme>` / `<prosody>` / `<break>` tags directly in `text`.

## Adding more Piper voices

Voices live in `/voices` inside the container. To add one at runtime:

```bash
docker compose exec backend /app/scripts/download_voice.sh es/es_AR/daniela/high
docker compose restart backend
```

The script path is `<lang>/<lang_country>/<voice>/<quality>` — browse the catalog at
<https://huggingface.co/rhasspy/piper-voices/tree/main>.

To bake an extra voice into the image, append another `scripts/download_voice.sh …` line to `backend/Dockerfile`.

## Extending

To add richer annotation metadata (emphasis, prosody curves, alignments, speaker IDs):

1. Extend `backend/app/models.py:Annotation`.
2. Translate the new fields in `backend/app/tts.py` — either to espeak markup or to a Piper-friendly text rewrite.

To swap Piper for another neural engine (Coqui XTTS, Kokoro, …):

1. Replace `pip install piper-tts` in `backend/Dockerfile`.
2. Reimplement `backend/app/piper_engine.py` against the new engine's API — `synthesize(text, voice_name, length_scale) -> wav_bytes` is the contract that `tts.py` depends on.

## Development without Docker

```bash
# backend
cd backend
sudo apt-get install espeak-ng ffmpeg
pip install -r requirements.txt
VOICES_DIR=./voices ./scripts/download_voice.sh es/es_MX/ald/medium
VOICES_DIR=./voices uvicorn app.main:app --reload --port 10001

# frontend (separate shell)
cd frontend
npm install
VITE_API_URL=http://localhost:10001 npm run dev -- --port 10002
```
