# Backend (FastAPI voice server) image, used by Render (see render.yaml).
# Python matches the local setup the voice pipeline was verified on.
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# ffmpeg: audio decoding for edge-tts/miniaudio paths; libportaudio2/libsndfile1: audio libs
# that sounddevice/soundfile load; build-essential: any package without a prebuilt wheel.
RUN apt-get update && apt-get install -y --no-install-recommends \
        ffmpeg libportaudio2 libsndfile1 build-essential \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/Backend

# CPU-only torch first (for Silero VAD), so pip never pulls the multi-GB CUDA build.
COPY Backend/requirements.txt .
RUN pip install torch==2.14.0 --index-url https://download.pytorch.org/whl/cpu \
    && pip install -r requirements.txt

COPY Backend/ /app/Backend/

EXPOSE 8000

# One process: each call keeps its state in memory, so all calls must reach the same process.
# Render sets $PORT; proxy headers so wss:// and client IPs come through Render's proxy.
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*' --ws-ping-interval 20 --ws-ping-timeout 30"]
