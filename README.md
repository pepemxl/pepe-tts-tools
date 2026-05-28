# pepe-tts-tools

Containerized text-to-speech app with phoneme-level pronunciation control.

- **Frontend**: Vite + React (TypeScript)
- **Backend**: FastAPI + [espeak-ng](https://github.com/espeak-ng/espeak-ng) + ffmpeg
- **Output formats**: `wav`, `flac`, `ogg`, `webm`
- **Annotations**: per-word phoneme overrides (IPA, Kirshenbaum, or espeak internal), plus SSML passthrough

## Quick start

```bash
docker compose up --build
```

Then open <http://localhost:10002>. The FastAPI docs are at <http://localhost:10001/docs>.

## Architecture

```
┌──────────────────┐         ┌──────────────────┐
│  Vite + React    │ ──HTTP─▶│  FastAPI         │
│  (host :10002)   │         │  (host :10001)   │
└──────────────────┘         │   ├─ espeak-ng   │
                             │   └─ ffmpeg      │
                             └──────────────────┘
```

- `espeak-ng` synthesizes WAV (it has native phoneme + SSML support).
- `ffmpeg` transcodes WAV → flac / ogg (vorbis) / webm (opus).

## API

### `POST /api/synthesize`

```json
{
  "text": "I love tomatoes.",
  "voice": "en",
  "format": "ogg",
  "rate": 175,
  "pitch": 50,
  "volume": 100,
  "ssml": false,
  "annotations": [
    { "text": "tomatoes", "phonemes": "təˈmɑːtoʊz", "alphabet": "ipa" }
  ]
}
```

Returns an audio stream with the requested MIME type.

### `POST /api/phonemize`

Returns the phoneme transcription of a string in the requested alphabet —
useful for pre-filling annotations from the UI.

```json
{ "text": "tomato", "voice": "en", "alphabet": "ipa" }
```

### `GET /api/voices`

Lists espeak-ng voices/languages.

## Annotation model

Each annotation is a `{text, phonemes, alphabet}` triple. Before synthesis the
backend substitutes every occurrence of `text` with the espeak phoneme markup
`[[...]]`, sorted longest-first so overlapping spans resolve deterministically.

This gives you a simple way to override pronunciation without writing SSML:

| alphabet      | example                       |
| ------------- | ----------------------------- |
| `ipa`         | `təˈmɑːtoʊ`                   |
| `kirshenbaum` | `t@m'A:tO`                    |
| `espeak`      | espeak-ng's internal phonemes |

If you'd rather use full SSML, set `ssml: true` and include `<phoneme>` /
`<prosody>` / `<break>` tags directly in `text`.

## Extending

The annotation schema is intentionally small (`text`/`phonemes`/`alphabet`).
To support richer metadata — emphasis, prosody curves, alignments, speaker
IDs — extend `backend/app/models.py:Annotation` and translate the new fields
into espeak markup (or SSML) in `apply_annotations()` in `backend/app/tts.py`.

To swap espeak-ng for a neural engine (Piper, Coqui XTTS, etc.):

1. Replace the apt install in `backend/Dockerfile` with the engine's deps.
2. Reimplement `synthesize()` and `phonemize()` in `backend/app/tts.py` —
   the FastAPI layer and frontend stay unchanged.

## Development

Backend (without Docker):

```bash
cd backend
pip install -r requirements.txt
sudo apt-get install espeak-ng ffmpeg
uvicorn app.main:app --reload
```

Frontend (without Docker):

```bash
cd frontend
npm install
npm run dev
```

Set `VITE_API_URL=http://localhost:10001` so the dev proxy targets the local
backend instead of the container hostname.
