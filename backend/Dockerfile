FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    VOICES_DIR=/voices \
    COQUI_TOS_AGREED=1 \
    HF_HOME=/opt/hf-cache \
    TTS_HOME=/opt/tts \
    HOME=/tmp \
    NUMBA_CACHE_DIR=/tmp/numba-cache \
    MPLCONFIGDIR=/tmp/matplotlib

RUN apt-get update && apt-get install -y --no-install-recommends \
        espeak-ng \
        ffmpeg \
        libsndfile1 \
        curl \
        ca-certificates \
        build-essential \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install CPU-only PyTorch first so coqui-tts doesn't pull in the
# CUDA-bundled wheel (saves ~2 GB).
RUN pip install --index-url https://download.pytorch.org/whl/cpu \
        torch==2.4.1 torchaudio==2.4.1

COPY requirements.txt .
RUN pip install -r requirements.txt

# Pre-download Piper voices.
COPY scripts ./scripts
RUN chmod +x scripts/*.sh && \
    scripts/download_voice.sh es/es_MX/ald/medium && \
    scripts/download_voice.sh en/en_US/amy/medium

# Pre-download the XTTS v2 model (~1.8 GB) so the first request isn't
# blocked on a download. COQUI_TOS_AGREED=1 accepts the CPML license
# non-interactively (non-commercial use only — see Coqui's license).
RUN python -c "from TTS.api import TTS; TTS('tts_models/multilingual/multi-dataset/xtts_v2', progress_bar=False)"

# Cleanup build deps to shrink the image.
RUN apt-get purge -y build-essential && apt-get autoremove -y

COPY app ./app

# /voices/refs holds user-uploaded reference clips. Pre-create so volume
# mounts inherit ownership.
RUN mkdir -p /voices/refs

# The app runs as the host user (APP_UID/APP_GID), not root — see
# scripts/entrypoint.sh. It fixes ownership of the writable paths at start.
ENTRYPOINT ["/app/scripts/entrypoint.sh"]

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
