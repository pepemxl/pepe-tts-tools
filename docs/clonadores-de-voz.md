# Mejores clonadores de voz para TTS

_Consultado: 2026-12-26. Estos modelos cambian cada pocos meses: revisa las [fuentes](#fuentes) antes de decidir._

## Recomendación rápida

| Necesidad | Opción |
| --- | --- |
| Empezar en español con lo más fácil | **ElevenLabs** (nube, de pago) |
| Acento latino o mexicano, entrenando un modelo propio | **VoxCPM2** con LoRA ([detalles](#espanol-latinoamericano-y-mexicano)) |
| Local, gratis, con uso comercial y sin entrenar | **Qwen3-TTS**, variante *Base* |
| Agentes de voz en tiempo real | **Cartesia Sonic 3.6** (nube) |

Es una recomendación por facilidad, licencia e idiomas. No hemos probado estos modelos en este proyecto.

## Calidad al clonar

La tabla *Controlled Voice* de Artificial Analysis compara todos los modelos con las mismas 8 voces clonadas, según las preferencias de los oyentes.

| Lugar | Modelo | Elo | USD por 1M de caracteres |
| --- | --- | --- | --- |
| 1 | QwenAudio4-TTS-Preview | 1265 | 19.31 |
| 2 | MOSS-TTS-2.0-Pro-Preview | 1245 | 2.99 |
| 3 | Seed TTS 3.0 | 1235 | sin API |
| 6 | HeyGen Voice | 1190 | 30.00 |
| 9 | Fish Audio S3 Pro | 1172 | 15.00 |
| 11 | Eleven v4 Turbo | 1160 | 40.00 |
| 13 | Cartesia Sonic 3.6 | 1159 | 49.00 |
| 14 | Inworld Realtime TTS-2 | 1147 | 20.83 |
| 24 | Ming-3.0-tts (abierto) | 1072 | — |
| 58 | **XTTS v2 (motor actual del proyecto)** | 834 | — |
| 59 | OpenVoice v2 (abierto) | 821 | — |

Cómo leerla:

- Solo usa voces en inglés (4 de EE. UU. y 4 del Reino Unido). **En español el orden puede cambiar.**
- Mide qué audio prefiere la gente, no el parecido exacto con la voz original.
- Las diferencias pequeñas no son concluyentes: el margen es de unos ±10 a ±17 puntos.
- Qwen3-TTS y VoxCPM2 no aparecen en la tabla. QwenAudio4-TTS es otro modelo, así que su puntaje no aplica a Qwen3-TTS.

<a id="espanol-latinoamericano-y-mexicano"></a>

## Español latinoamericano y mexicano

Modelos abiertos para usar como base, en orden de prueba:

| Modelo | Por qué usarlo | Limitación | Licencia |
| --- | --- | --- | --- |
| **VoxCPM2** | Ajuste LoRA oficial con 5–10 min de audio | Más errores de palabras que Qwen o Fish; velocidad en CPU sin publicar | Apache 2.0 |
| **Chatterbox LatAm** | Resemble AI lo ajustó para `es-419` / `es-MX` | Retirado y sin mantenimiento desde agosto de 2026; el audio lleva marca de agua; sin resultados publicados | MIT |
| **Qwen3-TTS Base** | Buen equilibrio entre claridad y parecido; versiones para CPU | No documenta acentos del español; el ajuste es completo (sin LoRA documentado) y de una sola voz | Apache 2.0 |
| **Fish Audio S2 Pro** | El que menos errores comete en español | Uso comercial solo con acuerdo | Investigación |

**Recomendación:** VoxCPM2 como base y Chatterbox LatAm como referencia de acento. Los pasos están en el [plan de entrenamiento en la nube y TTS local](plan-entrenamiento-y-tts-local.md).

Resultados en español de la prueba MiniMax, publicados por los autores de VoxCPM2:

| Modelo | Errores de palabras (menos es mejor) | Parecido de voz (más es mejor) |
| --- | --- | --- |
| VoxCPM2 | 1.44 % | 83.1 |
| Qwen3-TTS | 1.13 % | 81.4 |
| Fish Audio S2 | 0.91 % | 77.6 |
| ElevenLabs | 1.08 % | 61.5 |

Ninguna de estas cifras mide el acento latino, y no encontramos una comparación confiable que lo haga. Hay que decidirlo de oído, con hablantes mexicanos.

Por API y sin entrenar, empieza con ElevenLabs y una muestra que ya tenga el acento buscado.

## En la nube

| Servicio | Audio de muestra | Notas |
| --- | --- | --- |
| **ElevenLabs** | Instantáneo: 1–2 min. Profesional: 30 min o más | Opción sencilla para empezar; de las más caras |
| **Cartesia Sonic 3.6** | 10 s (aprovecha hasta 60 s) | Anuncia menos de 90 ms de latencia del modelo; las mediciones externas, con red incluida, van de 101 a 282 ms |
| **Inworld Realtime TTS-2** | 5–15 s | Acepta `es` y `es-MX`; precio base de 25 USD por 1M de caracteres, menor por volumen |

## Locales y abiertos

| Modelo | Español | Licencia | Requisitos y notas |
| --- | --- | --- | --- |
| **Qwen3-TTS** (0.6B / 1.7B) | Sí | Apache 2.0 | Clona con 3 s. Usa la variante *Base*. VRAM aproximada, según terceros: 4–6 GB / 6–8 GB |
| **Ming-3.0-tts** (0.5B / MoE) | Sí | MIT (repositorio) | Entre los mejores abiertos de la tabla. Probado por sus autores en GPU de centro de datos; no publica VRAM mínima. Confirma la licencia de los pesos |
| **VoxCPM2** (2B) | Sí, entre 30 idiomas | Apache 2.0 | Unos 8 GB de VRAM, según sus autores |
| **OpenVoice v2** | Sí | MIT | Solo clona el timbre, no el acento ni la emoción |
| **F5-TTS** | Sin verificar | Código MIT, **pesos CC-BY-NC** | Los pesos no admiten uso comercial |
| **XTTS v2** (actual) | Sí | CPML | Sin uso comercial |

## Qué implica para este proyecto

- **Candidato a reemplazar XTTS v2: VoxCPM2**, por el ajuste con poco audio, que permite buscar el acento mexicano. **Qwen3-TTS Base** es el plan B si VoxCPM2 es demasiado lento en CPU.
- **F5-TTS no resuelve la licencia comercial**, y OpenVoice v2 sí, pero puntúa casi igual que XTTS v2.
- **Hardware**: el backend corre solo en CPU y está limitado a 5 GB de RAM en `docker-compose.yml`. Falta medir si VoxCPM2 o Qwen3-TTS caben y a qué velocidad; probablemente convenga una GPU.
- Antes de migrar, compara ambos motores con las mismas tomas y frases en español. Los pasos están en [Swapping the cloning engine](../README.md#swapping-the-cloning-engine).

## Cómo obtener un buen clon

- Graba sin eco ni ruido, con una sola persona hablando.
- Usa el acento y el tono que quieres obtener.
- Clona solo tu voz o la de alguien que te haya dado permiso.
- Revisa la licencia de los **pesos**, no solo la del código, antes de vender algo.

## Fuentes

- [Artificial Analysis: Controlled Voice](https://artificialanalysis.ai/text-to-speech/leaderboard/controlled-voice)
- ElevenLabs: [clonación instantánea](https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/instant-voice-cloning) y [profesional](https://elevenlabs.io/docs/voices/voice-cloning/professional-voice-cloning)
- Cartesia: [clonación](https://www.cartesia.ai/product/voice-cloning) y [medición de latencia de Vapi](https://humannessindex.vapi.ai/models/cartesia-sonic-3-6)
- [Inworld TTS](https://inworld.ai/tts)
- Qwen3-TTS: [repositorio](https://github.com/QwenLM/Qwen3-TTS) y [estimación de VRAM de terceros](https://dev.to/czmilo/qwen3-tts-the-complete-2026-guide-to-open-source-voice-cloning-and-ai-speech-generation-1in6)
- [Ming-3.0-tts](https://github.com/inclusionAI/Ming-3.0-tts)
- VoxCPM2: [modelo](https://huggingface.co/openbmb/VoxCPM2) y [resultados por idioma](https://github.com/OpenBMB/VoxCPM)
- [Chatterbox LatAm](https://huggingface.co/ResembleAI/Chatterbox-Multilingual-es-mx-latam) y [aviso de retiro](https://github.com/resemble-ai/chatterbox)
- [OpenVoice](https://github.com/myshell-ai/OpenVoice)
- [F5-TTS](https://github.com/SWivid/F5-TTS)
