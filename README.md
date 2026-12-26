# pepe-tts-tools

Containerized text-to-speech app with phoneme-level pronunciation control.

- **Frontend**: Vite + React (TypeScript)
- **Backend**: FastAPI
- **Engines**:
  - [Piper](https://github.com/rhasspy/piper) — neural, natural-sounding (default). Ships with `es_MX-ald-medium` (Mexican Spanish) and `en_US-amy-medium`.
  - [espeak-ng](https://github.com/espeak-ng/espeak-ng) — formant synth with first-class phoneme markup and SSML, used when you need fine-grained pronunciation control or auto IPA generation.
  - [Coqui XTTS v2](https://huggingface.co/coqui/XTTS-v2) — zero-shot **voice cloning**. Upload a 6–30 s reference clip and any text is synthesized in that voice. Multilingual (es, en, fr, de, it, pt, …).
- **Output formats**: `wav`, `flac`, `ogg`, `webm`
- **Annotations**: per-span pronunciation overrides — respellings for Piper, IPA / Kirshenbaum / internal phonemes for espeak.

## Quick start

```bash
docker compose up --build
```

Then open <http://localhost:10002>. The FastAPI docs are at <http://localhost:10001/docs>.

The first build downloads:

- Piper voices (`es_MX-ald-medium`, `en_US-amy-medium`) — ~130 MB.
- CPU-only PyTorch + Coqui XTTS v2 model — ~3.5 GB.

Final backend image is ~4 GB. The container needs **at least 4 GB of available RAM** because XTTS loads ~1.5 GB into memory at startup.

> **License note:** the XTTS v2 model is released under the [Coqui Public Model License](https://coqui.ai/cpml) — non-commercial use only. The Dockerfile sets `COQUI_TOS_AGREED=1` to accept it non-interactively. If you need commercial use, see [Swapping the cloning engine](#swapping-the-cloning-engine).

## Architecture

```
┌──────────────────┐         ┌──────────────────────────────┐
│  Vite + React    │ ──HTTP─▶│  FastAPI                     │
│  (host :10002)   │         │  (host :10001)               │
└──────────────────┘         │   ├─ piper (onnxruntime)     │
                             │   ├─ espeak-ng (subprocess)  │
                             │   ├─ coqui XTTS v2 (torch)   │
                             │   └─ ffmpeg (transcoding)    │
                             └──────────────────────────────┘
                                          │
                                          ▼
                             named volumes:
                               voice-refs  → /voices/refs (user clips)
                               tts-cache   → XTTS model cache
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

- `engine`: `"piper"` (default), `"espeak"` (phoneme/SSML control), `"coqui"` (voice cloning from one clip) or `"profile"` (Voice Studio profile).
- `modulation` (optional, any engine): pitch/tempo/EQ post-processing — see [Voice Studio](#voice-studio-record--modulate--speak-any-language).
- `voice`:
  - Piper: ONNX filename stem in `/voices` (`es_MX-ald-medium`, …).
  - espeak: language code (`es-mx`, `en`, …).
  - coqui: name of a reference clip in `/voices/refs` (uploaded via the UI or `POST /api/voice-refs`).
- `language`: coqui only — ISO code (`es`, `en`, `fr`, …).
- `rate`: wpm for espeak; `length_scale = 175 / rate` for Piper; `speed = rate / 175` for coqui.
- `pitch`, `volume`, `ssml`: espeak-only.

### `POST /api/phonemize`

Returns the IPA / Kirshenbaum transcription of a string (always via espeak-ng).
Useful for pre-filling annotations from the UI.

```json
{ "text": "México", "voice": "es-mx", "alphabet": "ipa" }
```

### `GET /api/voices`

Returns each engine's voice catalog:

```json
{
  "piper":  [{ "code": "es_MX-ald-medium", "language": "es_MX", "name": "es_MX-ald-medium" }, …],
  "espeak": [{ "code": "es-mx", "language": "es-mx", "name": "spanish-mexican" }, …],
  "coqui":  [{ "code": "my-voice", "language": "", "name": "my-voice" }, …]
}
```

### Voice-reference endpoints (XTTS only)

- `GET /api/voice-refs` — list uploaded clips.
- `POST /api/voice-refs` — multipart upload (`name=<slug>`, `file=<audio>`). The clip is normalized to mono 22 kHz WAV.
- `DELETE /api/voice-refs/{name}` — delete a clip.

From the CLI:

```bash
curl -F name=my-voice -F file=@sample.wav http://localhost:10001/api/voice-refs
```

## Annotation model

Each annotation is a `{text, phonemes, alphabet}` triple. The interpretation depends on the engine:

| Engine | What `phonemes` means | Example |
| --- | --- | --- |
| `piper` | Literal respelling — `text` is substituted with `phonemes` before synthesis. The model phonemizes the substituted text normally. | `{"text": "tweet", "phonemes": "tuit", "alphabet": "respell"}` |
| `espeak` | Phoneme transcription wrapped in `[[…]]` markup. | `{"text": "tomato", "phonemes": "təˈmɑːtoʊ", "alphabet": "ipa"}` |
| `coqui` | Literal respelling (same as Piper). | `{"text": "wifi", "phonemes": "uifi", "alphabet": "respell"}` |

Substitutions are applied longest-match-first so overlapping spans resolve deterministically. If you'd rather use full SSML, switch the engine to `espeak`, set `ssml: true`, and embed `<phoneme>` / `<prosody>` / `<break>` tags directly in `text`.

## Voice cloning (Coqui XTTS) workflow

1. Open the UI, pick **coqui XTTS (voice cloning)** in the Engine dropdown.
2. In the **Reference clips** card, enter a short slug (e.g. `my-voice`), choose a clean 6–30 s audio file (any common format — WAV/FLAC/MP3/OGG), and click **Upload**. The file is normalized to mono 22 kHz WAV server-side.
3. Pick the language matching the text you want to generate (XTTS is multilingual but the language code matters — `es` for Spanish, `en` for English, etc.).
4. Type your text and synthesize.

Tips:

- The reference clip should be clean speech, single speaker, minimal background noise. Quality of the clone is bounded by the quality of the reference.
- Uploaded clips persist in the `voice-refs` docker volume across `docker compose down` / `up`.
- XTTS inference is CPU-only here and runs at roughly 2–5× realtime. For interactive use, consider switching to GPU by changing `gpu=False` to `gpu=True` in `backend/app/coqui_engine.py` and using an NVIDIA-enabled compose setup.

## Voice Studio (record → modulate → speak any language)

The **🎙 Voice Studio** tab (default) is an ElevenLabs-style workflow built on XTTS v2:

1. **Profile** — create a voice profile (e.g. `Mi voz`). Profiles live on the host in `LOCAL_DATA/profiles/<id>/` (`profile.json` + `takes/*.wav`).
2. **Record** — read the guided prompts (varied intonation, Spanish/English) with a live level meter and clipping warning, or upload existing audio. Every take is trimmed, high-passed and loudness-normalized (`loudnorm`, mono 22.05 kHz). XTTS conditions on **all** takes; aim for 30–90 s in total.
3. **Modulate** — pitch (±12 semitones), formant preservation (rubberband), tempo, bass/treble, gain and XTTS expressiveness (`temperature`), plus presets. *Preview* applies the settings to one of your takes instantly (no cloning) for A/B listening. The pitch shift can be applied:
   - `stage: "post"` — to the generated audio (fast; best for small shifts), or
   - `stage: "reference"` — to the reference takes, so XTTS generates the modulated voice natively (more natural for large shifts; shifted refs are cached).
4. **Generate** — one row per language (17 XTTS languages). Write one source text and click **Translate** (or **Translate & generate all**) to fill every row automatically, or edit rows by hand; generate one by one or all at once, download in wav/flac/ogg/webm.

### Automatic translation

Translation uses the Claude API (`claude-opus-5-5`, structured JSON output, one request for all target languages). Translations are written *to be spoken*: natural phrasing, symbols/units spelled out, names kept; Spanish targets Mexican Spanish. An optional tone hint (`"informal, para niños"`) is passed along. Results are cached in memory.

Enable it by giving the backend a key — in your shell or a git-ignored `.env` next to `docker-compose.yml`:

```bash
echo 'ANTHROPIC_API_KEY=sk-ant-...' >> .env
make up            # recreates the backend with the new env
```

Optional: `TRANSLATE_MODEL` (default `claude-opus-5-5`) and `TRANSLATE_EFFORT` (`low` default; `medium`/`high` for long or nuanced texts). Without a key, the UI shows translation as disabled and manual rows keep working. API calls are billed to your Anthropic account.

Speaker latents are cached per set of takes, so generating the same voice in several languages only pays the conditioning cost once.

### Voice Studio API

| Method & path | Purpose |
| --- | --- |
| `GET /api/studio/info` | Languages, recording prompts, sample texts, presets, rubberband availability |
| `GET/POST /api/profiles` | List / create (`{name, language}`) |
| `GET/PATCH/DELETE /api/profiles/{id}` | Read / update (`modulation`, `language`, `seseo`, `temperature`, `name`) / delete |
| `POST /api/profiles/{id}/takes` | Multipart `file` (+ `prompt`, `language`) — add a take |
| `GET /api/profiles/{id}/takes/{take}/audio` | Normalized take (WAV) |
| `DELETE /api/profiles/{id}/takes/{take}` | Remove a take |
| `POST /api/profiles/{id}/takes/{take}/preview` | Body: `Modulation` — modulated take, instant |
| `POST /api/profiles/{id}/synthesize` | `{text, language?, format, temperature?, modulation?, translate?, source_language?, style?}` → audio. With `translate: true` the text is first translated into `language`; the spoken text comes back URL-encoded in `X-Spoken-Text` |
| `POST /api/translate` | `{text, target_languages[], source_language?, style?}` → `{source_language, translations: {code: text}}` (503 if no key) |

Profiles are also a regular engine: `POST /api/synthesize` and batch assets accept `"engine": "profile", "voice": "<profile-id>", "language": "en"`, and any engine accepts an optional `modulation` object:

```json
{ "pitch_semitones": -2, "preserve_formants": true, "tempo": 1.0,
  "gain_db": 0, "bass_db": 3, "treble_db": 0, "stage": "post" }
```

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

## Batch synthesis from asset files

Drop an asset file (a dictionary of words + phonemes, or a list of arbitrary phrases) into `LOCAL_DATA/assets/` and run the batch processor — audio files and a manifest land under `LOCAL_DATA/output/assets/<asset_stem>/`.

```bash
make init-local-data              # creates LOCAL_DATA/{assets,output/assets} + copies examples
make up                           # if not running
make process-assets               # process all asset files
make process-asset NAME=spanish-words.json   # process one
```

The host's `./LOCAL_DATA` is bind-mounted into the backend container at `/data`, so the engines (Piper / espeak / XTTS) run inside Docker while reading/writing your local files.

### File ownership

The backend runs as **your user**, not root, so everything it writes to `LOCAL_DATA/` (profiles, takes, batch output, archived recordings) is yours. `backend/scripts/entrypoint.sh` starts as root only to hand the writable paths to `APP_UID:APP_GID` — fixing files left root-owned by older versions — and then drops privileges. The Makefile exports your `id -u` / `id -g` and runs `exec` commands (`make process-assets`, …) as you. With plain `docker compose`, the IDs default to `1000`; if yours differ, run `APP_UID=$(id -u) APP_GID=$(id -g) docker compose up -d`, or use `docker compose exec --user "$(id -u):$(id -g)" backend …` for one-off commands.

### Asset file format (JSON)

```json
{
  "defaults": {
    "engine": "espeak",      // espeak | piper | coqui
    "voice": "es-mx",
    "format": "wav",          // wav | flac | ogg | webm
    "alphabet": "ipa",        // default alphabet for shorthand items
    "rate": 175
  },
  "items": [
    { "word": "tomate", "phonemes": "toˈmate" },
    { "id": "city-mx", "word": "México", "phonemes": "ˈmexiko" },
    { "id": "greeting-1", "text": "Buenos días, bienvenido al sistema." },
    {
      "id": "wifi-mx", "word": "wifi", "phonemes": "uifi",
      "engine": "piper", "voice": "es_MX-ald-medium", "alphabet": "respell"
    }
  ]
}
```

- `defaults` (optional): any `SynthesisRequest` field — applies to every item unless overridden.
- `items[*]`: each item is one audio file. Shape:
  - Shorthand: `{word, phonemes, alphabet?, id?}` — synthesizes `word`, with one annotation that overrides its pronunciation. This is the dictionary case.
  - Full mode: `{id?, text, annotations?, engine?, voice?, …}` — same shape as the `/api/synthesize` body.
- `id` becomes the output filename (`<id>.<format>`). If not set, we slugify `word` or `text`.
- A bare JSON list `[ {...}, {...} ]` is also accepted (no defaults section).

### Asset file format (CSV / TSV)

The header row names the fields. Per-row overrides work the same as JSON.

```csv
word,phonemes,alphabet
tomate,toˈmate,ipa
México,ˈmexiko,ipa
```

### Output layout

```
LOCAL_DATA/
├── assets/
│   └── spanish-words.json
└── output/
    └── assets/
        └── spanish-words/
            ├── tomate.wav
            ├── city-mx.wav
            ├── wifi-mx.wav
            ├── greeting-1.wav
            └── manifest.json       # which items succeeded/failed, paths, errors
```

### API endpoints

- `GET /api/batch/assets` — list asset filenames currently under `/data/assets`.
- `POST /api/batch` with `{}` or `{"path": null}` — process the entire input dir.
- `POST /api/batch` with `{"path": "spanish-words.json"}` — process one file (path is resolved relative to `/data/assets` and is sandboxed).

## Swapping the cloning engine

The XTTS v2 model is non-commercial (CPML). To swap in a cloner whose license allows commercial use:

1. Replace `coqui-tts` in `requirements.txt` and the model-preload step in the Dockerfile with the new engine's package and weights (e.g. Qwen3-TTS *Base*, Apache 2.0, or OpenVoice v2, MIT). Avoid F5-TTS for commercial use: its code is MIT, but its pretrained weights are CC-BY-NC. See the [voice cloner comparison](docs/clonadores-de-voz.md) (in Spanish).
2. Reimplement `backend/app/coqui_engine.py` against the new engine. The contract that `tts.py` depends on is:

   ```python
   synthesize(text: str, ref_name: str, language: str, speed: float) -> wav_bytes
   list_refs() -> list[dict]
   preload() -> None
   ```

   Keep the same signatures and the rest of the app is unchanged.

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
