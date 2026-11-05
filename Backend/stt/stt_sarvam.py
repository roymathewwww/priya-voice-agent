"""Sarvam AI speech-to-text (saaras:v4) — built for Indian-accented speech.

Contract: transcribe_audio(audio_chunk: bytes, language: str | None) -> str
Input is a VAD-finalized PCM16 mono 16kHz chunk. Raises on failure or timeout so
the provider layer can fall back to another engine.
"""

from __future__ import annotations

import io
import json
import logging
import os
import time
import wave

import requests

from . import config
from .domain_vocab import KEYTERMS
from metrics.provider_metrics import record_provider_metric

logger = logging.getLogger(__name__)

_ENDPOINT = "https://api.sarvam.ai/speech-to-text"
_LANGUAGE_CODES = {"en": "en-IN", "hi": "hi-IN", "hinglish": "hi-IN", "mr": "mr-IN", "ta": "ta-IN"}
_session = requests.Session()


def _wav_bytes(pcm16: bytes) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(config.TARGET_SAMPLE_RATE)
        wf.writeframes(pcm16)
    return buf.getvalue()


def prewarm() -> None:
    """Open the HTTPS connection ahead of the first transcription; a cold one adds ~0.4s."""
    try:
        _session.get("https://api.sarvam.ai/", timeout=4)
    except requests.RequestException as exc:
        logger.debug("Sarvam prewarm failed: %s", exc)


def transcribe_audio(audio_chunk: bytes, language: str | None = None) -> str:
    if not audio_chunk:
        return ""
    api_key = os.getenv("SARVAM_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("SARVAM_API_KEY not set. Sarvam STT cannot run.")

    started = time.perf_counter()
    response = _session.post(
        _ENDPOINT,
        headers={"api-subscription-key": api_key},
        files={"file": ("chunk.wav", _wav_bytes(audio_chunk), "audio/wav")},
        data={
            "model": os.getenv("SARVAM_STT_MODEL", "saaras:v4"),
            # "unknown" = Sarvam detects the language itself. Passing the call's current
            # language (en-IN at the start) made Marathi come back translated into English and
            # Hindi come back romanized, so the agent never saw that the caller switched.
            # SARVAM_STT_FORCE_SESSION_LANGUAGE=true restores the old behaviour.
            "language_code": (
                _LANGUAGE_CODES.get((language or "en").lower(), "en-IN")
                if os.getenv("SARVAM_STT_FORCE_SESSION_LANGUAGE", "false").strip().lower() == "true"
                else "unknown"
            ),
            "mode": "transcribe",
            "keyterms": json.dumps(KEYTERMS),
        },
        timeout=float(os.getenv("SARVAM_STT_TIMEOUT_SECONDS", "4.0")),
    )
    response.raise_for_status()
    latency = time.perf_counter() - started
    record_provider_metric("stt_latency", "sarvam", latency * 1000.0)

    text = (response.json().get("transcript") or "").strip()
    if text:
        logger.info("STT (Sarvam %s) produced '%s' in %.3fs",
                    os.getenv("SARVAM_STT_MODEL", "saaras:v4"),
                    text.encode("ascii", "replace").decode("ascii"), latency)
    return text
