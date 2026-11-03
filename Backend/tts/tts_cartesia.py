"""Cartesia Sonic TTS adapter.

This adapter preserves the existing TTS engine contract:
    generate_speech_stream(text, preferred_language) -> Iterator[bytes]

It requests raw PCM16 little-endian audio at 24kHz mono and yields the raw
audio chunks directly to `RealEstateTTSProcessor._run_tts()`.
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import queue
import threading
import time
import uuid

import numpy as np
import websockets
from metrics.provider_metrics import record_provider_metric

logger = logging.getLogger(__name__)

SAMPLE_RATE = 24000
_FADE_SAMPLES = int(SAMPLE_RATE * 0.05)
_SENTINEL = object()

_DEFAULT_INDIAN_FEMALE_VOICE_ID = "95d51f79-c397-46f9-b49a-23763d3eaa2d"  # Hinglish Speaking Lady.


def _language_for(preferred_language: str | None) -> str:
    if preferred_language == "mr":
        return "mr"
    if preferred_language in ("hi", "hinglish"):
        return "hi"
    return "en"


_CARTESIA_MALE_VOICE_ID = "846d0300-3944-460d-a77c-7d98d4a9463c"

CARTESIA_VOICE_CATALOG = {
    # ── Distinct Female Cartesia Voices ────────────────────────────────
    "kore": "95d51f79-c397-46f9-b49a-23763d3eaa2d",        # Warm Indian Multilingual Female (Priya)
    "priya": "95d51f79-c397-46f9-b49a-23763d3eaa2d",       # Warm Indian Female
    "neerja": "95d51f79-c397-46f9-b49a-23763d3eaa2d",      # Expressive Indian Female
    "divya": "ff1bb1a9-c582-4570-9670-5f46169d0fc8",       # Indian Customer Support Female
    "siya": "ff1bb1a9-c582-4570-9670-5f46169d0fc8",        # Friendly Customer Support Female
    "anika": "3b554273-4299-48b9-9aaf-eefd438e3941",       # Indian Conversational Lady
    "avni": "3b554273-4299-48b9-9aaf-eefd438e3941",        # Gentle Indian Female
    "swara": "c1abd502-9231-4558-a054-10ac950c356d",       # Hindi Narrator Woman
    "neha": "c1abd502-9231-4558-a054-10ac950c356d",        # Hindi Dynamic Female
    "sarah": "6947b957-7209-416a-a162-85a03e920954",       # Professional Executive Female
    "jessica": "6947b957-7209-416a-a162-85a03e920954",     # Fluent Executive Female
    "jenny": "6ccbfb76-1fc6-48f7-b71d-91ac6298247b",       # Tessa Expressive US Female
    "aoede": "79a125e8-cd45-4c13-8a67-188112f4dd22",       # Soft Western Female
    "olivia": "f786b574-daa5-4673-aa0c-cbe3e8534c02",      # Katie US Female Agent
    "katie": "f786b574-daa5-4673-aa0c-cbe3e8534c02",       # Katie US Voice Agent
    "tessa": "6ccbfb76-1fc6-48f7-b71d-91ac6298247b",       # Tessa US Expressive
    "kavya": "5c42302c-194b-4d0c-ba1a-8cb485c84ab9",       # Educational Female
    "aditi": "5c42302c-194b-4d0c-ba1a-8cb485c84ab9",       # Gentle Narration Female
    "maya": "820a3788-2b37-4d21-847a-b65d8a68c99a",        # Dynamic Commercial Female
    "rishika": "820a3788-2b37-4d21-847a-b65d8a68c99a",     # Commercial Insurance Female
    "naina": "e90c6678-f0d3-4767-9708-86d7769135a5",       # Conversational Female
    "nikita": "e90c6678-f0d3-4767-9708-86d7769135a5",      # Articulate Female
    "shreya": "b629001b-d906-4cdf-9653-ff27063ff490",      # Confident Professional Female
    "ishita": "b629001b-d906-4cdf-9653-ff27063ff490",      # Vibrant Female
    "female": "95d51f79-c397-46f9-b49a-23763d3eaa2d",      # Default Female

    # ── Distinct Male Cartesia Voices ──────────────────────────────────
    "puck": "846d0300-3944-460d-a77c-7d98d4a9463c",        # Barun - Friendly Indian Male
    "prabhat": "846d0300-3944-460d-a77c-7d98d4a9463c",     # Clear Indian Male
    "charon": "b7d50908-b17c-442d-ad8d-730c6fd2b2e6",      # Deep Baritone Male
    "manohar": "b7d50908-b17c-442d-ad8d-730c6fd2b2e6",     # Deep Indian Male
    "fenrir": "a1674a2f-1a92-4d2c-8067-270830cb8b3e",      # Authoritative Expressive US Male
    "guy": "a1674a2f-1a92-4d2c-8067-270830cb8b3e",         # Confident US Male
    "mark": "2ee87190-8f84-4925-97da-e52547f9462c",        # Sales Conversational Male
    "devansh": "2ee87190-8f84-4925-97da-e52547f9462c",     # Sales & Marketing Male
    "terrence": "50d3beb4-80ea-4802-8387-6c93379e5429",    # Calm Deep Support Male
    "dhruv": "50d3beb4-80ea-4802-8387-6c93379e5429",       # Reassuring Advisory Male
    "arjun": "69267136-1bdc-410f-ad71-7840d82d1102",       # Indian English Financial Male
    "rohit": "69267136-1bdc-410f-ad71-7840d82d1102",       # Expressive Conversational Male
    "shubh": "42b08331-4475-4d56-b0ff-eb80ae93f545",       # Hindi Male Narrator
    "madhur": "42b08331-4475-4d56-b0ff-eb80ae93f545",      # Warm Hindi Male
    "vivaan": "c45bc5ec-5968-4f0e-a500-0775d70675d6",      # Commercial Dynamic Male
    "atharv": "c45bc5ec-5968-4f0e-a500-0775d70675d6",      # Modern Corporate Male
    "aditya": "7ee96277-3e81-4204-9a84-934c76b9f298",      # Charismatic Consultant Male
    "ashutosh": "7ee96277-3e81-4204-9a84-934c76b9f298",    # Senior Consultant Male
    "karan": "ee7ea9f8-c0c1-498d-9234-11153833d1e0",       # Professional Male
    "wasim": "ee7ea9f8-c0c1-498d-9234-11153833d1e0",       # Sales Specialist Male
    "male": "846d0300-3944-460d-a77c-7d98d4a9463c",        # Default Male
}


def _voice_for(preferred_language: str | None, voice_id: str | None = None) -> str:
    # Share the production client's strict India-locale policy so legacy direct
    # calls cannot reintroduce retired IDs or foreign-accented voices.
    from .cloud_tts_client import _native_indian_cartesia_voice_id

    target_key = (voice_id or "").strip().lower()
    return _native_indian_cartesia_voice_id(
        preferred_language,
        target_key=target_key,
        voice_id=voice_id,
    )


def _optimize_text(text: str) -> str:
    try:
        from tts.speech_formatter import optimize_for_tts

        return optimize_for_tts(text)
    except Exception:
        logger.debug("speech_formatter unavailable, using raw text")
        return text


def _append_version(endpoint: str, version: str) -> str:
    if "cartesia_version=" in endpoint:
        return endpoint
    separator = "&" if "?" in endpoint else "?"
    return f"{endpoint}{separator}cartesia_version={version}"


async def _connect(endpoint: str, api_key: str):
    headers = {"X-API-Key": api_key}
    try:
        return await websockets.connect(
            endpoint,
            additional_headers=headers,
            ping_interval=None,
            close_timeout=1,
        )
    except TypeError:
        return await websockets.connect(
            endpoint,
            extra_headers=headers,
            ping_interval=None,
            close_timeout=1,
        )


def _safe_put(output_queue: queue.Queue, item) -> None:
    try:
        output_queue.put(item, timeout=0.5)
    except queue.Full:
        logger.warning("Cartesia TTS output queue full; dropping chunk")


async def _stream_cartesia(
    text: str,
    preferred_language: str | None,
    output_queue: queue.Queue,
    voice_id: str | None = None,
) -> None:
    api_key = os.getenv("CARTESIA_API_KEY", "").strip()
    if not api_key:
        logger.warning("CARTESIA_API_KEY not set. Cartesia TTS cannot run.")
        return

    version = os.getenv("CARTESIA_VERSION", "2026-03-01")
    endpoint = _append_version(os.getenv("CARTESIA_WS_URL", "wss://api.cartesia.ai/tts/websocket"), version)
    context_id = str(uuid.uuid4())
    language = _language_for(preferred_language)
    timeout_s = float(os.getenv("CARTESIA_TIMEOUT_SECONDS", "15.0"))
    selected_voice_id = _voice_for(preferred_language, voice_id)

    request = {
        "model_id": os.getenv("CARTESIA_MODEL_ID", "sonic-3.5"),
        "transcript": text,
        "voice": {
            "mode": "id",
            "id": selected_voice_id,
            "__experimental_controls": {
                "speed": float(os.getenv("CARTESIA_SPEED", "0.88"))
            }
        },
        "language": language,
        "context_id": context_id,
        "output_format": {
            "container": "raw",
            "encoding": "pcm_s16le",
            "sample_rate": SAMPLE_RATE,
        },
        "add_timestamps": False,
        "continue": False,
    }
    logger.info(
        "[TTS CARTESIA] model=%s voice_id=%s language=%s",
        request["model_id"],
        selected_voice_id,
        language,
    )

    websocket = await _connect(endpoint, api_key)
    try:
        await websocket.send(json.dumps(request))
        while True:
            raw_message = await asyncio.wait_for(websocket.recv(), timeout=timeout_s)
            if isinstance(raw_message, bytes):
                raw_message = raw_message.decode("utf-8", errors="replace")
            message = json.loads(raw_message)
            message_type = message.get("type")

            if message_type == "chunk":
                data = base64.b64decode(message.get("data") or b"")
                if data:
                    _safe_put(output_queue, data)
            elif message_type == "error":
                raise RuntimeError(message.get("message") or message.get("title") or "Cartesia TTS error")

            if message.get("done") is True:
                break
    finally:
        await websocket.close()


def _run_producer(
    text: str,
    preferred_language: str | None,
    output_queue: queue.Queue,
    voice_id: str | None = None,
) -> None:
    try:
        asyncio.run(_stream_cartesia(text, preferred_language, output_queue, voice_id))
    except Exception as exc:
        logger.exception("Cartesia TTS generation failed: %s", exc)
    finally:
        _safe_put(output_queue, _SENTINEL)


def _apply_fade_in(chunk: bytes, faded_samples: int) -> tuple[bytes, int]:
    if not chunk or faded_samples >= _FADE_SAMPLES:
        return chunk, faded_samples
    if len(chunk) % 2:
        chunk = chunk[:-1]
    samples = np.frombuffer(chunk, dtype=np.int16).astype(np.float32)
    fade_count = min(len(samples), _FADE_SAMPLES - faded_samples)
    if fade_count <= 0:
        return chunk, faded_samples
    start = faded_samples / float(_FADE_SAMPLES)
    stop = (faded_samples + fade_count) / float(_FADE_SAMPLES)
    samples[:fade_count] *= np.linspace(start, stop, fade_count, endpoint=False)
    return np.clip(samples, -32768, 32767).astype(np.int16).tobytes(), faded_samples + fade_count


def _apply_fade_out(chunk: bytes) -> bytes:
    if not chunk:
        return chunk
    if len(chunk) % 2:
        chunk = chunk[:-1]
    samples = np.frombuffer(chunk, dtype=np.int16).astype(np.float32)
    fade_count = min(len(samples), _FADE_SAMPLES)
    if fade_count <= 0:
        return chunk
    samples[-fade_count:] *= np.linspace(1.0, 0.0, fade_count)
    return np.clip(samples, -32768, 32767).astype(np.int16).tobytes()


def generate_speech_stream(
    text: str,
    preferred_language: str | None = None,
    voice_id: str | None = None,
):
    """Yield PCM16 mono 24kHz chunks from Cartesia Sonic."""
    if not text or not text.strip():
        yield b""
        return

    optimized_text = _optimize_text(text)
    output_queue: queue.Queue = queue.Queue(maxsize=64)
    producer = threading.Thread(
        target=_run_producer,
        args=(optimized_text, preferred_language, output_queue, voice_id),
        daemon=True,
    )

    started_at = time.perf_counter()
    first_chunk_at = None
    chunk_count = 0
    bytes_out = 0
    faded_samples = 0
    previous_chunk = None

    producer.start()

    while True:
        item = output_queue.get()
        if item is _SENTINEL:
            break
        if not isinstance(item, (bytes, bytearray)) or not item:
            continue

        chunk, faded_samples = _apply_fade_in(bytes(item), faded_samples)
        if previous_chunk is not None:
            if first_chunk_at is None:
                first_chunk_at = time.perf_counter()
            chunk_count += 1
            bytes_out += len(previous_chunk)
            yield previous_chunk
        previous_chunk = chunk

    if previous_chunk:
        final_chunk = _apply_fade_out(previous_chunk)
        if first_chunk_at is None:
            first_chunk_at = time.perf_counter()
        chunk_count += 1
        bytes_out += len(final_chunk)
        yield final_chunk

    total_s = time.perf_counter() - started_at
    ttfb_s = (first_chunk_at - started_at) if first_chunk_at is not None else total_s
    logger.info(
        "[TTS METRICS] provider=cartesia ttfb_ms=%.1f total_ms=%.1f chunks=%d bytes=%d",
        ttfb_s * 1000.0,
        total_s * 1000.0,
        chunk_count,
        bytes_out,
    )
    record_provider_metric("tts_ttfb", "cartesia", ttfb_s * 1000.0)
    record_provider_metric("tts_total", "cartesia", total_s * 1000.0)
