# Plan: entrenar en la nube y hacer TTS en local

_Fecha: 2026-12-26 · Estado: propuesta, nada ejecutado todavía · Precios y versiones consultados ese día_

**Objetivo:** clonar voz en español latinoamericano, con preferencia por el acento mexicano. La GPU se alquila solo para entrenar; el audio se genera en el equipo propio.

## Alcance decidido

| Tema | Decisión (2026-12-26) | Consecuencia |
| --- | --- | --- |
| Voces | Una sola, por ahora | Un LoRA y un solo permiso |
| Uso | Personal | XTTS v2 sigue siendo válido; si cambia a comercial, hay que descartarlo |
| Generación | Por lotes | No hace falta tiempo real ni, en principio, una GPU local |

## Decisión propuesta

1. **Modelo base: VoxCPM2 con LoRA.** Tiene guía oficial de ajuste, pide poco audio y su licencia es Apache 2.0.
2. **Referencia de acento: Chatterbox LatAm.** Sirve para comparar, no como base a largo plazo: el proyecto se retiró en agosto de 2026.
3. **Plan B: Qwen3-TTS Base**, si VoxCPM2 no cabe o resulta demasiado lento sin GPU. **Respaldo: XTTS v2**, que ya funciona en el proyecto.
4. **Nube: Runpod**, con una GPU de 24 GB o 48 GB por horas.

La comparación completa está en [clonadores de voz](clonadores-de-voz.md#espanol-latinoamericano-y-mexicano).

## El riesgo principal: la velocidad en local

El equipo tiene un Ryzen 7 7735HS (16 hilos), unos 11 GB de RAM en WSL y ninguna GPU NVIDIA detectada. Entrenar en la nube no resuelve eso.

RTF = segundos de cómputo por segundo de audio; menos de 1 es más rápido que el tiempo real.

| Modelo | Velocidad publicada | En CPU |
| --- | --- | --- |
| VoxCPM2 | RTF 0.30 en RTX 4090; 1.76 en Apple M4 Pro con Metal (Q8) | **Sin datos** |
| Qwen3-TTS | — | RTF de 0.6 a 4, según tamaño, motor y procesador |
| Chatterbox multilingüe | — | RTF 14.5 en una prueba con 4 hilos (ONNX q4) |
| XTTS v2 (actual) | — | RTF de 2 a 5 en este proyecto |

Por eso la fase 1 mide la velocidad local **antes** de gastar en entrenamiento.

## Fase 1. Probar en local sin entrenar

1. Graba una muestra limpia de 10 a 15 segundos con acento mexicano.
2. Genera las [20 frases de prueba](#frases-de-prueba) con XTTS v2, VoxCPM2, Chatterbox LatAm y Qwen3-TTS Base.
3. Para VoxCPM2 en CPU, usa `llama.cpp-omni` con los pesos GGUF Q8. `VoxCPM.cpp` y la versión ONNX no admiten VoxCPM2.
4. Si no cabe o tarda demasiado, genera las muestras en una GPU alquilada. Así separas calidad de velocidad.
5. Anota RTF, RAM máxima y la evaluación de oído.

Detén el backend durante las mediciones: con sus 5 GB asignados queda poca RAM libre.

**Para continuar:**

| Resultado en local | Qué hacer |
| --- | --- |
| RTF ≤ 5 | Continuar; es similar a XTTS hoy |
| RTF de 5 a 10 | Aceptable para lotes que corran de noche |
| RTF > 10 o no cabe en RAM | Probar Qwen3-TTS 0.6B o generar los lotes en la nube |

Como referencia, 10 minutos de audio tardan 50 minutos con RTF 5 y 100 minutos con RTF 10.

Si un modelo sin entrenar ya suena mexicano y se parece a la voz, **no hace falta entrenar**: salta a la fase 5.

## Fase 2. Preparar los datos

| Meta | Audio | Método |
| --- | --- | --- |
| Primera prueba con una voz | 10 min | LoRA |
| Voz más estable | 30–60 min | LoRA |

VoxCPM2 anuncia que bastan de 5 a 10 minutos. Los 30–60 minutos son un margen prudente, no un requisito del modelo.

**Cómo grabar**

- Un solo hablante por voz, sin eco, ruido ni música.
- Clips de 3 a 30 segundos, con menos de 0.5 s de silencio al final.
- Acento y tono iguales a los que quieres obtener: el modelo copia lo que oye.
- Variedad: preguntas, números, fechas, siglas y nombres mexicanos.
- Guarda los originales sin procesar, en WAV.

**Aprovechar Voice Studio.** Cada toma guarda su audio normalizado y la frase leída (`prompt`) en `LOCAL_DATA/profiles/<id>/`. Falta un script que lo convierta al formato de entrenamiento, y conviene revisar que la frase coincida con lo que se dijo. Las tomas pueden durar hasta 60 s, así que hay que cortar las que pasen de 30 s.

**Formato** (`train.jsonl`, un objeto por línea):

```json
{"audio": "wavs/0001.wav", "text": "¿A qué hora sale el camión a Guadalajara?", "ref_audio": "wavs/0042.wav"}
```

- `ref_audio` es opcional: otro clip de la misma voz. La guía recomienda incluirlo en 30–50 % de las líneas.
- Aparta cerca del 10 % en `val.jsonl` y no lo uses para entrenar.
- No incluyas las 20 frases de prueba en el entrenamiento.

**Corpus públicos.** OpenSLR tiene español de Chile, Colombia, Perú y Argentina con licencia CC BY-SA 4.0, pero no encontramos uno mexicano. Para una sola voz no hacen falta: el acento sale de las grabaciones de esa persona. Si no es la tuya, pide permiso por escrito.

## Fase 3. Entrenar en la nube

### Qué GPU alquilar

La guía de VoxCPM2 estima unos 20 GB de VRAM para LoRA y 40 GB para el ajuste completo.

| GPU en Runpod (*Secure Cloud*) | VRAM | USD por hora | Uso |
| --- | --- | --- | --- |
| RTX A5000 | 24 GB | 0.27 | LoRA al menor costo |
| RTX 4090 | 24 GB | 0.89 | LoRA más rápido |
| A40 | 48 GB | 0.59 | **Recomendada para empezar:** LoRA con holgura |
| A100 80 GB | 80 GB | 2.09 | Ajuste completo, solo si LoRA no alcanza |

Alternativas: **Vast.ai** suele ser más barata, pero la calidad del equipo varía según el anfitrión. **Modal** cobra por segundo y conviene para automatizar entrenamientos (A10 a unos 0.99 USD/h y L40S a unos 1.99 USD/h).

### Presupuesto

No hay tiempos de entrenamiento publicados para este caso. Suponiendo 8 horas de GPU por voz, con instalación y pruebas incluidas:

| Concepto | Costo |
| --- | --- |
| 8 h de A40 | 4.72 USD |
| 50 GB de almacenamiento en red durante un mes | 4.50 USD |
| **Total aproximado** | **9.22 USD** |

Pon un límite de gasto de 20 USD para el primer experimento y apaga la GPU al terminar. El disco sigue cobrando aunque esté apagada.

### Pasos

```bash
# En la máquina alquilada
git clone https://github.com/OpenBMB/VoxCPM.git
cd VoxCPM
pip install -e .

# Edita conf/voxcpm_v2/voxcpm_finetune_lora.yaml (valores abajo)
python scripts/train_voxcpm_finetune.py \
  --config_path conf/voxcpm_v2/voxcpm_finetune_lora.yaml

# Prueba un punto de control
python scripts/test_voxcpm_lora_infer.py \
  --lora_ckpt checkpoints/lora/step_0000200 \
  --text "Quiero dos tacos y un agua de jamaica." --output prueba.wav
```

| Parámetro | Valor inicial |
| --- | --- |
| `train_manifest` / `val_manifest` | `train.jsonl` / `val.jsonl` |
| `sample_rate` | `16000` (no usar 48000; la salida sí es de 48 kHz) |
| `learning_rate` | `0.0001` |
| `lora.r` / `lora.alpha` | `32` / `32` |
| `batch_size` | `16`; bájalo si falta memoria |
| `num_iters` | Ver nota |

**Cuidado con el sobreajuste.** El ejemplo oficial usa 1000 iteraciones, pero la guía dice que una voz suele necesitar de 1 a 3 épocas. Con 10 minutos de audio, eso son pocas decenas de pasos. Guarda puntos de control desde el principio y elige por la prueba de la fase 4, no por ser el último.

### Seguridad

- La voz es un dato personal: súbela solo a almacenamiento privado, por `scp` o `rsync`.
- No publiques el LoRA ni los audios en repositorios públicos.
- Descarga `lora_weights.safetensors` y `lora_config.json`, comprueba que cargan y después borra datos y discos de la nube.

## Fase 4. Evaluar

Genera las 20 frases con cada punto de control, el modelo sin entrenar y XTTS v2.

| Aspecto | Cómo medirlo | Meta inicial |
| --- | --- | --- |
| Acento | A ciegas, 3 o más hablantes mexicanos, de 1 a 5 | Promedio ≥ 4 |
| Seseo | Contar *c/z* pronunciadas como en España | 0 casos |
| Parecido | A ciegas contra la voz real, de 1 a 5 | Promedio ≥ 4 |
| Claridad | Transcribir con un reconocedor de voz y contar errores | No peor que el modelo sin entrenar |
| Estabilidad | Contar cortes, repeticiones y ruidos | ≤ 1 de 20 |

Las metas son propias, no un estándar. Si falla el acento, agrega datos antes de subir los pasos. Si falla la claridad, usa un punto de control anterior. Prueba el ajuste completo solo al final.

### Frases de prueba

1. ¿A qué hora sale el camión a Guadalajara?
2. La cita es el quince de marzo a las diez y media.
3. Cecilia hizo cinco cenas sencillas en su casa.
4. El zapatero de Zacatecas cerró su taller.
5. Son mil doscientos cincuenta pesos con ochenta centavos.
6. Marca al 55 1234 5678, extensión 902.
7. Voy a tramitar el RFC y la CURP en el SAT.
8. ¡Qué padre te quedó la presentación!
9. Vivimos cerca de Xochimilco, no de Tlalnepantla.
10. Mi abuela nació en Oaxaca y mi abuelo en Mérida.
11. Ahorita te marco, estoy saliendo del metro.
12. Quiero dos tacos y un agua de jamaica.
13. ¿Ustedes ya habían venido a Querétaro?
14. El IMSS abrió una clínica en Ecatepec.
15. La temperatura bajó a tres grados en Chihuahua.
16. Necesito una solución eficaz, precisa y sencilla.
17. Llovió toda la noche y la calle amaneció llena de lodo.
18. Lo siento mucho, no pude llegar a tiempo.
19. El examen de sexto grado será el miércoles.
20. Descarga la app, crea tu cuenta y confirma tu e-mail.

## Fase 5. TTS en local

```text
Voice Studio ──► backend actual (FastAPI)
                    ├─ piper / espeak / XTTS v2
                    └─ HTTP ──► servicio "cloner"
                                 └─ VoxCPM2 + LoRA de cada voz
```

1. **Servicio aparte** en `docker-compose.yml`, para no mezclar dependencias con `coqui-tts` ni compartir su límite de memoria.
2. **Archivos:** `LOCAL_DATA/models/<voz>/`, con el LoRA, su configuración y una nota de versión, datos y permisos.
3. **Motor nuevo** en el backend, por ejemplo `voxcpm_engine.py`, elegible por perfil y desde los lotes (`app.batch`). XTTS v2 queda como respaldo.
4. **Sin seseo forzado al inicio:** `apply_seseo` se hizo para XTTS. Actívalo en el motor nuevo solo si la prueba lo exige.
5. **Arranque bajo demanda:** con 11 GB de RAM no conviene tener XTTS y VoxCPM2 cargados a la vez.

Con PyTorch, el LoRA se carga así:

```python
from voxcpm import VoxCPM

model = VoxCPM.from_pretrained("openbmb/VoxCPM2", lora_weights_path="/data/models/mi-voz")
wav = model.generate(text="Hola, ¿cómo estás?")
```

**Por comprobar antes de entrenar:** no confirmamos que `llama.cpp-omni` acepte un LoRA. Quizá haya que fusionarlo con el modelo y convertirlo a GGUF. Prueba ese camino con un LoRA mínimo; si no funciona, queda PyTorch en CPU, que necesita más RAM.

## Orden de trabajo

- [ ] Grabar la muestra de 10–15 s
- [ ] Medir RTF y RAM en local (fase 1)
- [ ] Comparar los cuatro modelos con las 20 frases
- [ ] Decidir: usar sin entrenar, entrenar VoxCPM2 o pasar al plan B
- [ ] Script para exportar un perfil de Voice Studio a `train.jsonl`
- [ ] Comprobar el camino de LoRA a CPU con un entrenamiento mínimo
- [ ] Grabar 10 min y entrenar el primer LoRA
- [ ] Evaluar a ciegas; ampliar a 30–60 min si hace falta
- [ ] Integrar el servicio local en Voice Studio

## Cuándo revisar este plan

- **Más voces o acentos:** un LoRA y un permiso por hablante.
- **Uso comercial:** descarta XTTS v2, F5-TTS y Fish Audio S2 Pro sin acuerdo.
- **Uso interactivo:** exige RTF menor que 1 y, probablemente, una GPU local.

## Fuentes

- VoxCPM2: [modelo](https://huggingface.co/openbmb/VoxCPM2), [repositorio](https://github.com/OpenBMB/VoxCPM), [guía de ajuste](https://voxcpm.readthedocs.io/en/latest/finetuning/finetune.html) y [uso con llama.cpp-omni](https://voxcpm.readthedocs.io/en/latest/deployment/voxcpm_cpp.html)
- [Qwen3-TTS: ajuste fino](https://github.com/QwenLM/Qwen3-TTS/tree/main/finetuning)
- Qwen3-TTS en CPU: [prueba en i7-12700H](https://x.com/analogalok/status/2096958693393018883), [Qwen3-TTS-GGUF](https://github.com/HaujetZhao/Qwen3-TTS-GGUF) y [prueba en Apple M1](https://deepwiki.com/gabriele-mastrapasqua/qwen3-tts/7-performance)
- Chatterbox: [LatAm](https://huggingface.co/ResembleAI/Chatterbox-Multilingual-es-mx-latam), [repositorio](https://github.com/resemble-ai/chatterbox) y [prueba en CPU](https://ithub.global.ssl.fastly.net/gianni-cor/chatterbox.cpp)
- Precios: [Runpod](https://www.runpod.io/pricing) y [Modal](https://modal.com/pricing)
- Corpus OpenSLR: [Chile](https://www.openslr.org/71/), [Colombia](https://www.openslr.org/72/), [Perú](https://www.openslr.org/73/) y [Argentina](https://www.openslr.org/61/)
