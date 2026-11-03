"""
cloud_tts_client.py — Premium TTS Client with Vocal Stability & Breath Injection

This module provides a high-quality streaming TTS layer compatible with the existing
RealEstateTTSProcessor._run_tts() contract (yields PCM16 bytes chunks).

Key features:
  - Vocal stability settings (stability=0.75, similarity_boost=0.85 for ElevenLabs;
    speed=0.92 for Cartesia — slightly slower = warmer, more grounded)
  - Automated text pre-processing: inject logical commas and ellipsis at natural
    breath points so the synthesiser introduces human-like pauses
  - Cartesia by default; ElevenLabs only when explicitly selected
  - Async generator interface: `stream_tts_audio(text, language)` → AsyncGenerator[bytes]
  - Sync generator interface: `generate_speech_stream(text, language)` → Iterator[bytes]
    (drop-in replacement for tts_cartesia.generate_speech_stream)

Breath injection strategy:
  ● Transition / hedging words  → insert "..." after them
  ● Conjunctions joining clauses → insert "," before them
  ● Long sub-clauses (> 8 words) → insert "," at natural syllable break
  ● End of sentence              → preserved as-is
"""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import queue
import re
import threading
import time
import uuid
from typing import AsyncGenerator, Iterator, Optional

import numpy as np
import websockets

from .expression import to_cartesia_markup

logger = logging.getLogger("tts.cloud_tts_client")

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

SAMPLE_RATE_HZ = 24_000           # Cartesia / ElevenLabs PCM16 output rate
_FADE_SAMPLES = int(SAMPLE_RATE_HZ * 0.04)  # 40ms fade-in/out to prevent clicks
_SENTINEL = object()              # Queue EOF marker

# Cartesia defaults
_CARTESIA_SPEED = float(os.getenv("CARTESIA_SPEED", "1.0"))    # Natural, comfortable conversational tone

# ElevenLabs voice settings — these directly map to their API schema
_ELEVENLABS_VOICE_SETTINGS = {
    "stability": 0.75,            # Lower = more expressive; 0.75 = calm but not monotone
    "similarity_boost": 0.85,     # High similarity to original voice cloning target
    "style": 0.25,                # Subtle expressiveness enhancement
    "use_speaker_boost": True,
}
_DEFAULT_ELEVENLABS_VOICE_ID = os.getenv("ELEVENLABS_VOICE_ID", "EXAVITQu4vr4xnSDxMaL")
_ELEVENLABS_MODEL = os.getenv("ELEVENLABS_MODEL", "eleven_flash_v2_5")  # Fastest latency model

# ---------------------------------------------------------------------------
# Breath & Rhythm Injection
# ---------------------------------------------------------------------------

# Words after which an ellipsis "..." is injected to force a thinking pause
_HEDGE_WORDS = frozenset({
    "well", "actually", "so", "honestly", "basically", "honestly",
    "truthfully", "clearly", "naturally", "obviously", "right", "now",
    "look", "listen", "okay", "alright", "anyway",
})


def inject_breath_cues(text: str) -> str:
    """
    Insert natural pause markers into raw LLM text before sending to TTS.
    Also normalizes ALL-CAPS words (e.g. WOW -> Wow) to prevent letter spelling and pitch spikes.
    """
    if not text or not text.strip():
        return text

    # Normalize ALL-CAPS words (e.g. WOW -> Wow, REALLY -> really)
    try:
        from tts.speech_formatter import normalize_caps
        text = normalize_caps(text)
    except Exception:
        pass

    words = text.split()
    result: list[str] = []

    for i, word in enumerate(words):
        clean = word.rstrip(".,!?;:").lower()

        # Hedge / transition word at start of sentence or after another sentence end → add gentle comma
        is_sentence_start = (i == 0 or (result and result[-1][-1] in (".", "!", "?")))
        if clean in _HEDGE_WORDS and is_sentence_start:
            # Strip trailing comma/period from the word itself, then append comma micro-pause
            result.append(word.rstrip(".,") + ",")
            continue

        # No commas forced before "and/but/so..." or into long clauses: Sonic 3.x paces itself
        # from the sentence, and the extra pauses made speech choppy and flat ("Jaipur, and
        # Jodhpur"); the LLM's own commas and dashes now carry the phrasing.
        result.append(word)

    processed = " ".join(result)

    # Clean up any double punctuation artifacts (avoid heavy ellipsis)
    processed = re.sub(r"([,]){2,}", r"\1", processed)
    processed = re.sub(r"(\.){3,}", r".", processed)
    processed = re.sub(r"\s+", " ", processed).strip()

    return processed


# ---------------------------------------------------------------------------
# Fade helpers (prevent audio pops)
# ---------------------------------------------------------------------------

def _apply_fade_in(chunk: bytes, faded: int) -> tuple[bytes, int]:
    if not chunk or faded >= _FADE_SAMPLES:
        return chunk, faded
    if len(chunk) % 2:
        chunk = chunk[:-1]
    samples = np.frombuffer(chunk, dtype=np.int16).astype(np.float32)
    fade_n = min(len(samples), _FADE_SAMPLES - faded)
    if fade_n <= 0:
        return chunk, faded
    start = faded / _FADE_SAMPLES
    stop = (faded + fade_n) / _FADE_SAMPLES
    samples[:fade_n] *= np.linspace(start, stop, fade_n, endpoint=False)
    return np.clip(samples, -32768, 32767).astype(np.int16).tobytes(), faded + fade_n


def _apply_fade_out(chunk: bytes) -> bytes:
    if not chunk:
        return chunk
    if len(chunk) % 2:
        chunk = chunk[:-1]
    samples = np.frombuffer(chunk, dtype=np.int16).astype(np.float32)
    n = min(len(samples), _FADE_SAMPLES)
    if n > 0:
        samples[-n:] *= np.linspace(1.0, 0.0, n)
    return np.clip(samples, -32768, 32767).astype(np.int16).tobytes()


# ---------------------------------------------------------------------------
# Cartesia TTS path
# ---------------------------------------------------------------------------

def _language_code(preferred_language: str | None) -> str:
    if preferred_language == "mr":
        return "mr"
    if preferred_language in ("hi", "hinglish"):
        return "hi"
    return "en"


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

# Current public India-locale voices verified through Cartesia's voice API.
# Keep these independent from the legacy persona catalog above: some older
# persona IDs are foreign-accented or no longer exist in the current API.
_CARTESIA_NATIVE_INDIAN_VOICES = {
    "en": {
        "female": "3b554273-4299-48b9-9aaf-eefd438e3941",  # Simi
        "male": "1259b7e3-cb8a-43df-9446-30971a46b8b0",    # Devansh
    },
    "hi": {
        "female": "95d51f79-c397-46f9-b49a-23763d3eaa2d",  # Arushi (Hinglish)
        "male": "fd2ada67-c2d9-4afe-b474-6386b87d8fc3",    # Ishan (Hinglish)
    },
    "mr": {
        "female": "5c32dce6-936a-4892-b131-bafe474afe5f",  # Anika
        "male": "f227bc18-3704-47fe-b759-8c78a450fdfa",    # Suresh
    },
}

_CARTESIA_APPROVED_INDIAN_VOICE_IDS = {
    "female": {
        "3b554273-4299-48b9-9aaf-eefd438e3941",  # Simi, Indian English
        "95d51f79-c397-46f9-b49a-23763d3eaa2d",  # Arushi, Hinglish
        "5c32dce6-936a-4892-b131-bafe474afe5f",  # Anika, Marathi
    },
    "male": {
        "1259b7e3-cb8a-43df-9446-30971a46b8b0",  # Devansh, Indian English
        "fd2ada67-c2d9-4afe-b474-6386b87d8fc3",  # Ishan, Hinglish
        "f227bc18-3704-47fe-b759-8c78a450fdfa",  # Suresh, Marathi
    },
}

_CARTESIA_MALE_PERSONAS = frozenset({
    "charon", "fenrir", "puck", "male", "man", "boy", "local_male",
    "shubh", "devansh", "aditya", "ashutosh", "arjun", "prabhat",
    "karan", "rohit", "manohar", "mark", "terrence", "dhruv",
    "vivaan", "atharv", "veer", "kunal", "wasim", "siddharth",
    "kaustubh", "virat", "yash", "chirag", "harsh", "rajan",
})


def _is_male_cartesia_persona(target_key: str, voice_id: str | None) -> bool:
    normalized = re.sub(r"[^a-z0-9_]+", " ", target_key.lower())
    if set(normalized.split()) & _CARTESIA_MALE_PERSONAS:
        return True
    return str(voice_id or "").strip() in {
        "846d0300-3944-460d-a77c-7d98d4a9463c",  # retired Barun ID
        _CARTESIA_NATIVE_INDIAN_VOICES["en"]["male"],
        _CARTESIA_NATIVE_INDIAN_VOICES["hi"]["male"],
        _CARTESIA_NATIVE_INDIAN_VOICES["mr"]["male"],
    }


def _native_indian_cartesia_voice_id(
    preferred_language: str | None,
    *,
    target_key: str,
    voice_id: str | None,
) -> str:
    language = _language_code(preferred_language)
    gender = "male" if _is_male_cartesia_persona(target_key, voice_id) else "female"
    requested_voice_id = str(voice_id or "").strip()
    if requested_voice_id in _CARTESIA_APPROVED_INDIAN_VOICE_IDS[gender]:
        return requested_voice_id
    env_names = {
        ("en", "female"): "CARTESIA_VOICE_ID_EN",
        ("en", "male"): "CARTESIA_VOICE_ID_MALE",
        ("hi", "female"): "CARTESIA_VOICE_ID_HI",
        ("hi", "male"): "CARTESIA_VOICE_ID_HI_MALE",
        ("mr", "female"): "CARTESIA_VOICE_ID_MR",
        ("mr", "male"): "CARTESIA_VOICE_ID_MR_MALE",
    }
    configured = os.getenv(env_names[(language, gender)], "").strip()
    if configured in _CARTESIA_APPROVED_INDIAN_VOICE_IDS[gender]:
        return configured
    if configured:
        logger.warning(
            "Ignoring non-Indian Cartesia override %s for %s/%s",
            env_names[(language, gender)],
            language,
            gender,
        )
    return _CARTESIA_NATIVE_INDIAN_VOICES[language][gender]

def _resolve_cartesia_voice_id(
    preferred_language: str | None = None,
    voice_id: str | None = None,
    custom_voice: str | None = None,
) -> str:
    target_key = (custom_voice or voice_id or "").strip().lower()
    return _native_indian_cartesia_voice_id(
        preferred_language,
        target_key=target_key,
        voice_id=voice_id,
    )


class _CartesiaSocket:
    """One long-lived Cartesia WebSocket shared by every sentence of every call.

    Opening a connection takes 0.5-0.9s while synthesis on an open one starts in about
    120ms, so connecting per sentence was most of the wait before the agent spoke.
    Sentences are multiplexed by context_id; if Cartesia drops the socket (say, after
    idling), the next request reconnects."""

    _FIRST_REPLY_TIMEOUT_S = 4.0

    def __init__(self):
        self._loop = asyncio.new_event_loop()
        threading.Thread(target=self._loop.run_forever, name="cartesia-ws", daemon=True).start()
        self._ws = None
        self._connect_lock: asyncio.Lock | None = None
        self._inboxes: dict[str, asyncio.Queue] = {}

    def prewarm(self) -> None:
        """Open the connection ahead of need; a no-op when it's already open."""
        if os.getenv("CARTESIA_API_KEY", "").strip():
            asyncio.run_coroutine_threadsafe(self._connection(), self._loop)

    def synthesize(self, request: dict, out_q: queue.Queue) -> None:
        """Blocking: put each PCM chunk of one request into out_q as it arrives."""
        asyncio.run_coroutine_threadsafe(self._synthesize(request, out_q), self._loop).result()

    async def _connection(self):
        if self._connect_lock is None:
            self._connect_lock = asyncio.Lock()
        async with self._connect_lock:
            if self._ws is None:
                version = os.getenv("CARTESIA_VERSION", "2026-03-01")
                ws_url = os.getenv("CARTESIA_WS_URL", "wss://api.cartesia.ai/tts/websocket")
                if "cartesia_version=" not in ws_url:
                    ws_url += f"{'&' if '?' in ws_url else '?'}cartesia_version={version}"
                headers = {"X-API-Key": os.getenv("CARTESIA_API_KEY", "").strip()}
                options = dict(ping_interval=20, ping_timeout=20, close_timeout=2, max_size=None)
                try:
                    ws = await websockets.connect(ws_url, additional_headers=headers, **options)
                except TypeError:
                    ws = await websockets.connect(ws_url, extra_headers=headers, **options)
                self._ws = ws
                asyncio.ensure_future(self._read(ws))
                logger.info("[CloudTTS-Cartesia] Connected; keeping the socket open for the next sentences")
            return self._ws

    async def _read(self, ws) -> None:
        try:
            async for raw in ws:
                msg = json.loads(raw)
                inbox = self._inboxes.get(msg.get("context_id"))
                if inbox is not None:
                    inbox.put_nowait(msg)
        except Exception as exc:
            logger.info("[CloudTTS-Cartesia] Socket closed: %s", exc)
        finally:
            if self._ws is ws:
                self._ws = None
            for inbox in list(self._inboxes.values()):
                inbox.put_nowait({"type": "error", "message": "connection closed"})

    async def _synthesize(self, request: dict, out_q: queue.Queue) -> None:
        context_id = request["context_id"]
        inbox: asyncio.Queue = asyncio.Queue()
        self._inboxes[context_id] = inbox
        try:
            for attempt in range(2):
                ws = await self._connection()
                try:
                    await ws.send(json.dumps(request))
                    msg = await asyncio.wait_for(inbox.get(), timeout=self._FIRST_REPLY_TIMEOUT_S)
                except (websockets.exceptions.ConnectionClosed, asyncio.TimeoutError):
                    msg = {"type": "error", "message": "connection closed"}
                if msg.get("message") == "connection closed" and attempt == 0:
                    # The socket went stale while idle: reconnect and send it again.
                    if self._ws is ws:
                        self._ws = None
                    try:
                        await ws.close()
                    except Exception:
                        pass
                    continue
                break
            timeout_s = float(os.getenv("CARTESIA_TIMEOUT_SECONDS", "15.0"))
            while True:
                if msg.get("type") == "chunk" and msg.get("data"):
                    out_q.put_nowait(base64.b64decode(msg["data"]))
                elif msg.get("type") == "error":
                    raise RuntimeError(msg.get("message") or "Cartesia error")
                if msg.get("done"):
                    return
                msg = await asyncio.wait_for(inbox.get(), timeout=timeout_s)
        finally:
            self._inboxes.pop(context_id, None)


_cartesia_socket: _CartesiaSocket | None = None
_cartesia_socket_lock = threading.Lock()


def _cartesia() -> _CartesiaSocket:
    global _cartesia_socket
    with _cartesia_socket_lock:
        if _cartesia_socket is None:
            _cartesia_socket = _CartesiaSocket()
        return _cartesia_socket


def prewarm_connection() -> None:
    """Open the Cartesia socket now (e.g. while the LLM is still thinking), so the reply's
    first sentence doesn't wait on a connection."""
    _cartesia().prewarm()


def _cartesia_request(
    text: str,
    preferred_language: str | None,
    voice_id: str | None = None,
    custom_voice: str | None = None,
    emotion: str | None = None,
) -> dict:
    context_id = str(uuid.uuid4())
    language = _language_code(preferred_language)
    selected_voice = _resolve_cartesia_voice_id(preferred_language, voice_id=voice_id, custom_voice=custom_voice)
    # Cartesia's emotion control only works for English.
    emotion = emotion if language == "en" else None
    logger.info(
        "[CloudTTS-Cartesia] Selected voice_id=%s (requested=%s custom_voice=%s) emotion=%s",
        selected_voice, voice_id, custom_voice, emotion or "auto",
    )

    # Sonic 3.x controls; speed < 1.0 → warmer, less rushed delivery. The emotion is this
    # sentence's cue from the LLM; without one the model reads the feeling from the words.
    generation_config: dict = {"speed": _CARTESIA_SPEED}
    if emotion:
        generation_config["emotion"] = emotion
    return {
        "model_id": os.getenv("CARTESIA_MODEL_ID", "sonic-3.6"),
        "transcript": to_cartesia_markup(text),
        "voice": {
            "mode": "id",
            "id": selected_voice,
        },
        "generation_config": generation_config,
        "language": language,
        "context_id": context_id,
        "output_format": {
            "container": "raw",
            "encoding": "pcm_s16le",
            "sample_rate": SAMPLE_RATE_HZ,
        },
        "add_timestamps": False,
        "continue": False,
    }


def _run_cartesia_producer(
    text: str,
    language: str | None,
    out_q: queue.Queue,
    voice_id: str | None = None,
    custom_voice: str | None = None,
    emotion: str | None = None,
) -> None:
    try:
        if not os.getenv("CARTESIA_API_KEY", "").strip():
            logger.error("[CloudTTS-Cartesia] CARTESIA_API_KEY not set.")
            return
        request = _cartesia_request(text, language, voice_id=voice_id, custom_voice=custom_voice, emotion=emotion)
        _cartesia().synthesize(request, out_q)
    except Exception as exc:
        logger.error("[CloudTTS-Cartesia] Stream error: %s", exc)
    finally:
        out_q.put(_SENTINEL)


# ---------------------------------------------------------------------------
# ElevenLabs TTS path
# ---------------------------------------------------------------------------

async def _stream_elevenlabs_async(
    text: str,
    preferred_language: str | None,
    out_q: queue.Queue,
) -> None:
    """
    Stream from ElevenLabs HTTP streaming API (SSE/chunked).
    Uses stability=0.75, similarity_boost=0.85 for warm, grounded vocal delivery.
    """
    import httpx  # lightweight HTTP client — already in most ML envs

    api_key = os.getenv("ELEVENLABS_API_KEY", "").strip()
    voice_id = _DEFAULT_ELEVENLABS_VOICE_ID
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}/stream"

    payload = {
        "text": text,
        "model_id": _ELEVENLABS_MODEL,
        "voice_settings": _ELEVENLABS_VOICE_SETTINGS,
        "output_format": "pcm_24000",
    }

    headers = {
        "xi-api-key": api_key,
        "Content-Type": "application/json",
        "Accept": "audio/mpeg",
    }

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            async with client.stream("POST", url, json=payload, headers=headers) as resp:
                resp.raise_for_status()
                async for chunk in resp.aiter_bytes(chunk_size=4096):
                    if chunk:
                        out_q.put(chunk)
    except Exception as exc:
        logger.error("[CloudTTS-ElevenLabs] Stream error: %s", exc)
    finally:
        out_q.put(_SENTINEL)


def _run_elevenlabs_producer(text: str, language: str | None, out_q: queue.Queue) -> None:
    try:
        asyncio.run(_stream_elevenlabs_async(text, language, out_q))
    except Exception as exc:
        logger.exception("[CloudTTS-ElevenLabs] Producer thread error: %s", exc)
    finally:
        out_q.put(_SENTINEL)


# ---------------------------------------------------------------------------
# Public API — matches tts_cartesia.generate_speech_stream contract
# ---------------------------------------------------------------------------

def generate_speech_stream(
    text: str,
    preferred_language: str | None = None,
    voice_id: str | None = None,
    custom_voice: str | None = None,
    emotion: str | None = None,
) -> Iterator[bytes]:
    """
    Synchronous generator yielding PCM16 mono 24kHz audio chunks.

    Drop-in replacement for `tts_cartesia.generate_speech_stream` used by
    `RealEstateTTSProcessor._run_tts()`.

    Pipeline:
    1. inject_breath_cues(text) — add natural pauses
    2. Route to a verified Cartesia India-locale voice, spoken with `emotion` if given
    3. Apply 40ms fade-in on first chunk, 40ms fade-out on last
    4. Yield raw PCM16 bytes
    """
    if not text or not text.strip():
        yield b""
        return

    # ── Step 1: breath injection ───────────────────────────────────────
    processed_text = inject_breath_cues(text.strip())
    logger.debug("[CloudTTS] Original: %r → Processed: %r", text[:80], processed_text[:80])

    # ── Step 2: route to provider ──────────────────────────────────────
    # The legacy ElevenLabs default voice is not guaranteed to be Indian.
    # Keep this adapter on the verified India-locale Cartesia catalog even if
    # an older deployment still carries CLOUD_TTS_PROVIDER=elevenlabs.
    cloud_provider = os.getenv("CLOUD_TTS_PROVIDER", "cartesia").strip().lower()
    use_elevenlabs = False
    if cloud_provider not in {"", "cartesia"}:
        logger.warning(
            "Ignoring CLOUD_TTS_PROVIDER=%s; native Indian voice policy requires Cartesia",
            cloud_provider,
        )
    # Unbounded: Cartesia chunks arrive on a shared event loop that must never block on a
    # slow consumer (a sentence synthesized ahead waits here while the one before plays).
    out_q: queue.Queue = queue.Queue()

    if use_elevenlabs:
        producer_fn = _run_elevenlabs_producer
        logger.info("[CloudTTS] Provider: ElevenLabs (stability=0.75 similarity=0.85)")
        producer = threading.Thread(
            target=producer_fn,
            args=(processed_text, preferred_language, out_q),
            daemon=True,
        )
    else:
        producer_fn = _run_cartesia_producer
        logger.info("[CloudTTS] Provider: Cartesia (speed=%.2f)", _CARTESIA_SPEED)
        producer = threading.Thread(
            target=producer_fn,
            args=(processed_text, preferred_language, out_q, voice_id, custom_voice, emotion),
            daemon=True,
        )

    started_at = time.perf_counter()
    first_chunk_at: Optional[float] = None
    faded_in = 0
    prev_chunk: Optional[bytes] = None
    chunk_count = 0
    bytes_total = 0

    producer.start()

    # ── Step 3 & 4: yield immediately for minimum latency ────────────────
    while True:
        item = out_q.get()
        if item is _SENTINEL:
            break
        if not isinstance(item, (bytes, bytearray)) or not item:
            continue

        raw_bytes = bytes(item)
        if first_chunk_at is None:
            first_chunk_at = time.perf_counter()

        chunk_count += 1
        bytes_total += len(raw_bytes)
        yield raw_bytes

    elapsed = time.perf_counter() - started_at
    ttfb = (first_chunk_at - started_at) if first_chunk_at else elapsed
    logger.info(
        "[CloudTTS] ttfb=%.0fms total=%.0fms chunks=%d bytes=%d provider=%s",
        ttfb * 1000,
        elapsed * 1000,
        chunk_count,
        bytes_total,
        "elevenlabs" if use_elevenlabs else "cartesia",
    )


async def stream_tts_audio(
    text: str,
    preferred_language: str | None = None,
) -> AsyncGenerator[bytes, None]:
    """
    Async generator interface — wraps the sync generator for use in async contexts
    (e.g. future fully-async pipeline refactors).

    Usage:
        async for chunk in stream_tts_audio(reply, language="en"):
            await websocket.send_bytes(chunk)
    """
    loop = asyncio.get_running_loop()
    # Run the blocking sync generator in a thread
    gen = generate_speech_stream(text, preferred_language)
    while True:
        try:
            chunk = await loop.run_in_executor(None, next, gen)
            yield chunk
        except StopIteration:
            break
        except Exception as exc:
            logger.error("[CloudTTS] async wrapper error: %s", exc)
            break
