# Estado del proyecto — pepe-tts-tools

_Última actualización: 2026-11-21 · Versión de la API: `0.4.0` (Voice Studio, sin commit aún) · Último commit: `e529e8b` ("clone voice")_

Aplicación de texto a voz (TTS) en contenedores, con control de pronunciación a nivel de fonema, clonación de voz y síntesis por lotes a partir de diccionarios de palabras. La guía de uso completa está en el [README](../README.md); este documento resume **qué está hecho, qué está en curso y qué falta**.

## Objetivo

Construir un servicio tipo ElevenLabs para crear herramientas TTS con **la voz propia, modulada y en varios idiomas**: grabar → ajustar el tono/carácter → generar en cualquier idioma soportado → integrar vía API o lotes.

## Resumen

| Área | Estado |
| --- | --- |
| Backend FastAPI (síntesis, fonemas, voces) | ✅ Funcional |
| Motor Piper (`es_MX-ald-medium`, `en_US-amy-medium`) | ✅ Funcional, motor por defecto |
| Motor espeak-ng (IPA / Kirshenbaum / SSML) | ✅ Funcional |
| Motor Coqui XTTS v2 (clonación de voz) | ✅ Funcional, solo CPU |
| Seseo para XTTS en español (`ce/ci/z → se/si/s`) | ✅ Implementado |
| Grabación de voz desde el navegador y archivo en `LOCAL_DATA/voices` | ✅ Implementado |
| Importar grabaciones locales como referencia XTTS | ✅ Implementado |
| Procesamiento por lotes (JSON / CSV / TSV) por CLI, API y UI | ✅ Implementado |
| **Voice Studio**: perfiles de voz con varias tomas | ✅ Implementado (v0.4.0) |
| Grabación guiada (frases, medidor de nivel, aviso de saturación) | ✅ Implementado |
| Modulación: tono ±12 st, timbre (rubberband), velocidad, graves/agudos, volumen, presets | ✅ Implementado, probado con ffmpeg real |
| Expresividad XTTS (`temperature`) y caché de *latents* por perfil | ✅ Implementado, **sin probar con el modelo real** |
| Generación multi-idioma (17 idiomas XTTS) desde la UI | ✅ Implementado |
| Traducción automática por idioma (Claude API, `/api/translate`, “traducir y generar todo”) | ✅ Implementado, probado con el SDK real y la API simulada; **falta probar con una API key** |
| Listas de palabras de 1.º a 6.º grado (JSON) | 🟡 Generadas, sin procesar a audio |
| Pruebas automatizadas | ❌ No existen |
| Documentación en `docs/` | 🟡 En curso (este archivo, [clonadores de voz](clonadores-de-voz.md) y [plan de entrenamiento](plan-entrenamiento-y-tts-local.md)) |

## Componentes

### Backend (`backend/app/`)

- `main.py` — endpoints FastAPI:
  - `GET /api/health`, `GET /api/voices`
  - `POST /api/synthesize`, `POST /api/phonemize`
  - `GET|POST /api/voice-refs`, `DELETE /api/voice-refs/{name}`, `POST /api/voice-refs/import`
  - `GET|POST /api/local-voices` — archiva clips con marca de tiempo (`<nombre>_AAMMDD_HHMMSS.<ext>`) en `/data/voices`
  - `GET /api/batch/assets`, `POST /api/batch` (acepta `path` y `overrides`)
- `tts.py` — orquestación: aplica anotaciones (de la más larga a la más corta), elige el motor y transcodifica con ffmpeg a `wav`, `flac`, `ogg` o `webm`.
- `piper_engine.py`, `coqui_engine.py` — adaptadores de cada motor. XTTS se precarga en segundo plano al arrancar.
- `batch.py` — procesador de assets; escribe audio y `manifest.json` en `LOCAL_DATA/output/assets/<asset>/`. Se ejecuta con `python -m app.batch`.

- `voice_studio.py` — perfiles (`LOCAL_DATA/profiles/<id>/profile.json` + `takes/*.wav`), tomas normalizadas, referencias moduladas en caché, frases de grabación y presets.
- `audio_fx.py` — modulación (rubberband o `asetrate`/`atempo` como respaldo), normalización de tomas y transcodificación.
- `studio_routes.py` — API `/api/studio/info`, `/api/translate` y `/api/profiles/...` (CRUD, tomas, vista previa, síntesis con traducción opcional).
- `translate.py` — traducción con Claude (`claude-opus-5-5`, salida JSON estructurada, una petición para todos los idiomas, caché en memoria). Requiere `ANTHROPIC_API_KEY`.

### Frontend (`frontend/src/`)

Dos pestañas: **🎙 Voice Studio** (`VoiceStudio.tsx`: perfil → grabar → tomas → tono y carácter → generar en varios idiomas) y **Synthesizer & batch** (la UI anterior), con las secciones: *Engine, voice & output*, *Reference clips* (subida, grabación con `MediaRecorder` e importación de voces locales), *Pronunciation overrides*, *Result* y *Batch processing*.

### Infraestructura

- `docker-compose.yml`: backend en `:10001`, frontend en `:10002`.
- Volúmenes: `voice-refs` (clips de referencia), `tts-cache` (modelo XTTS), bind-mount de `./LOCAL_DATA` → `/data` y del código fuente para recarga sin reconstruir la imagen.
- `Makefile`: objetivos para levantar el stack, pruebas rápidas (`test-synthesize`, `test-clone`), gestión de voces y procesamiento por lotes.

## Datos locales (`LOCAL_DATA/`, fuera de git)

| Asset | Ítems |
| --- | --- |
| `spanish-words-primero.json` | 406 |
| `spanish-words-segundo.json` | 545 |
| `spanish-words-tercero.json` | 729 |
| `spanish-words-cuarto.json` | 796 |
| `spanish-words-quinto.json` | 420 |
| `spanish-words-sexto.json` | 683 |
| `spanish-words.json` | 406 (misma lista que *primero*) |

- Los JSON se generan a partir de las listas maestras `*-words.md` con los scripts `LOCAL_DATA/_gen_words_*_from_md.py`, que usan espeak-ng dentro del contenedor para obtener el IPA.
- Única salida generada hasta ahora: `output/assets/spanish-words/`, con 6/6 ítems correctos. Es de la versión de ejemplo del asset, anterior a la lista actual de 406 palabras.
- Grabación de voz archivada: `voices/pepe2-voice_260529_005427.wav`.

## Pendientes y riesgos

0. **Probar Voice Studio con la imagen real** (`make rebuild`): la ruta rápida de XTTS (`get_conditioning_latents` + `inference` con `temperature`) solo se probó con un stub; si la API de `coqui-tts` difiere, cae a `tts.tts()` sin caché ni `temperature`.

- **Traducción**: necesita `ANTHROPIC_API_KEY` (en `.env`) y tiene costo por uso; sin key, la UI la muestra desactivada.
- **Voz con acento mexicano**: hay una propuesta para entrenar en la nube y generar en local, sin ejecutar. Ver [plan de entrenamiento](plan-entrenamiento-y-tts-local.md).
- **Siguientes pasos hacia “tipo ElevenLabs”**: API keys y límites de uso, historial de generaciones, streaming de audio, GPU para XTTS y motor con licencia comercial.
1. **Procesar las listas por grado** (`make process-asset NAME=spanish-words-primero.json`, etc.) y revisar los manifiestos para detectar fallos.
2. **Unificar los scripts `_gen_words_*`**: hay seis casi idénticos, uno por grado. Conviene uno solo que reciba parámetros y que viva en el repositorio (ahora están en `LOCAL_DATA/`, que git ignora).
3. **Pruebas**: no hay pruebas unitarias ni de integración. Las prioridades serían las anotaciones (`apply_annotations_*`), el seseo, `batch._build_request` y `resolve_safe` (sandbox de rutas).
4. **Rendimiento de XTTS**: solo CPU (entre 2 y 5 veces el tiempo real). Hay una opción de GPU documentada, pero no está configurada.
5. **Licencia**: XTTS v2 usa la CPML, que no permite uso comercial. Si se necesita, el candidato es VoxCPM2 y el plan B, Qwen3-TTS (ambos Apache 2.0 y con español); F5-TTS no sirve porque sus pesos son CC-BY-NC. Ver [comparativa de clonadores](clonadores-de-voz.md).
6. **Seguridad**: CORS abierto (`*`) y sin autenticación. Es aceptable en local, pero no para exponerlo en red.
7. ~~Archivos de `LOCAL_DATA/` creados como root~~ — resuelto: el backend corre con tu UID/GID (`scripts/entrypoint.sh`) y repara la propiedad al arrancar.
8. **Recursos**: la imagen del backend pesa ~4 GB y necesita ≥4 GB de RAM.

## Historial

| Commit | Cambio |
| --- | --- |
| `69f08cb` | Proyecto inicial: FastAPI + React, espeak-ng, Docker |
| `894f3c6` | Puertos 10001/10002 y Makefile |
| `e55c73f` | Motor Piper y script de descarga de voces |
| `e50ac15` | Motor Coqui XTTS v2 (clonación de voz) |
| `e529e8b` | Procesamiento por lotes, grabación/archivo de voces locales, importación de referencias, seseo |
| _(sin commit)_ | Voice Studio: perfiles, grabación guiada, modulación de tono/timbre, generación multi-idioma, traducción automática |
