"""
tts_sarvam.py — Sarvam AI Bulbul V3 REST TTS Adapter.

File Path: Backend/tts/tts_sarvam.py
Migration: Upgraded legacy voice models ("Priya", "Neha", "Rani") to Sarvam AI Bulbul V3 enterprise speakers.

Contract: generate_speech_stream(text, preferred_language, agent_id, speaker) -> Iterator[bytes]
          Yields raw PCM16 mono chunks at 24kHz.
"""

from __future__ import annotations

import base64
import logging
import os
import time
from typing import Iterator
import requests
from dotenv import load_dotenv

load_dotenv()

logger = logging.getLogger(__name__)

# ── Configuration & Endpoint ─────────────────────────────────────────────────
SARVAM_TTS_ENDPOINT = "https://api.sarvam.ai/text-to-speech"
# One kept-alive connection for every sentence: a fresh HTTPS connection per request cost
# about 2s, which made each reply take ~3s to start instead of ~1.3s.
_session = requests.Session()


def prewarm() -> None:
    """Open the HTTPS connection before the first sentence needs it."""
    try:
        _session.get("https://api.sarvam.ai/", timeout=4)
    except requests.RequestException as exc:
        logger.debug("[SarvamTTS] prewarm failed: %s", exc)
DEFAULT_MODEL = "bulbul:v3"
# 0.95 came out at ~127 words/min, slower than people talk on the phone; 1.15 is ~160-170.
DEFAULT_PACE = float(os.getenv("SARVAM_PACE", "1.15"))
# bulbul:v3 sampling temperature: higher gives livelier, more varied intonation (API default is lower).
DEFAULT_TEMPERATURE = float(os.getenv("SARVAM_TEMPERATURE", "0.8"))
SAMPLE_RATE = 24_000
CHUNK_BYTES = 2048       # Halved from 4096 — first audio chunk arrives ~80ms sooner

SARVAM_SPEAKER_MAPPING = {
    # Sarvam Female Speakers
    "shreya": "shreya",   # Authoritative / Professional Female
    "ishita": "ishita",   # Conversational / Dynamic Female
    "priya": "priya",     # Warm Female
    "neha": "neha",       # Expressive Female
    "anika": "shreya",
    "divya": "priya",
    "kore": "shreya",
    "aoede": "pooja",
    "jessica": "priya",
    "olivia": "shreya",
    "neerja": "shreya",
    "swara": "priya",
    "female": "shreya",
    "woman": "priya",
    "girl": "priya",
    "local_female": "shreya",

    # Sarvam Male Speakers — DISTINCT MAPPINGS
    "shubh": "shubh",     # Friendly Indian Male
    "aditya": "aditya",   # Deep Professional Male
    "ashutosh": "ashutosh", # Senior Advisory Male
    "puck": "shubh",      # Friendly Male
    "charon": "aditya",   # Deep Baritone Male
    "fenrir": "ashutosh", # Expressive Male
    "mark": "aditya",
    "terrence": "ashutosh",
    "devansh": "aditya",
    "dhruv": "shubh",
    "karan": "rohan",
    "arjun": "ashutosh",
    "vivaan": "shubh",
    "prabhat": "aditya",
    "madhur": "shubh",
    "manohar": "aditya",
    "guy": "ashutosh",
    "rohit": "rohan",
    "male": "aditya",
    "man": "aditya",
    "boy": "shubh",
    "local_male": "aditya",
    "default": "shreya",
}

SARVAM_MALE_KEYWORDS = {
    "puck", "charon", "fenrir", "mark", "terrence", "devansh", "dhruv",
    "vivaan", "atharv", "veer", "kunal", "wasim", "siddharth", "kaustubh",
    "virat", "yash", "chirag", "harsh", "rajan", "shubh", "aditya", "ashutosh",
    "rohit", "karan", "arjun", "prabhat", "madhur", "manohar", "guy", "male",
    "man", "boy"
}

# Language mapping to Sarvam AI BCP-47 codes
LANGUAGE_MAP = {
    "en": "en-IN",
    "english": "en-IN",
    "hi": "hi-IN",
    "hindi": "hi-IN",
    "hinglish": "hi-IN",
    "mr": "mr-IN",
    "marathi": "mr-IN",
    "ta": "ta-IN",
    "tamil": "ta-IN",
    "te": "te-IN",
    "telugu": "te-IN",
    "kn": "kn-IN",
    "kannada": "kn-IN",
    "ml": "ml-IN",
    "malayalam": "ml-IN",
    "bn": "bn-IN",
    "bengali": "bn-IN",
    "gu": "gu-IN",
    "gujarati": "gu-IN",
    "pa": "pa-IN",
    "punjabi": "pa-IN",
}


def _resolve_speaker(speaker_or_persona: str | None) -> str:
    """Resolve legacy persona names ("Priya", "Neha", "Rani") or voice inputs to Sarvam speakers."""
    if not speaker_or_persona:
        return SARVAM_SPEAKER_MAPPING["default"]
    key = speaker_or_persona.strip().lower()
    if key in SARVAM_SPEAKER_MAPPING:
        return SARVAM_SPEAKER_MAPPING[key]
    for name, sid in SARVAM_SPEAKER_MAPPING.items():
        if name in key or key in name:
            return sid
    if any(mk in key for mk in SARVAM_MALE_KEYWORDS):
        return "aditya"
    return SARVAM_SPEAKER_MAPPING.get(key, SARVAM_SPEAKER_MAPPING["default"])


def _resolve_language_code(preferred_language: str | None) -> str:
    """Resolve user/agent preferred language to Sarvam target_language_code."""
    if not preferred_language:
        return "en-IN"
    lang = preferred_language.strip().lower()
    return LANGUAGE_MAP.get(lang, "en-IN")


def generate_speech_stream(
    text: str,
    preferred_language: str | None = None,
    agent_id: str = "default",
    speaker: str | None = None,
    emotion: str | None = None,
) -> Iterator[bytes]:
    """
    Synthesize speech using Sarvam AI Bulbul V3 REST API.

    Decodes response['audios'][0] base64 binary stream into 24kHz PCM16 mono chunks.
    """
    if not text or not text.strip():
        return

    api_key = os.getenv("SARVAM_API_KEY", "").strip()
    if not api_key:
        logger.error("[SarvamTTS] SARVAM_API_KEY environment variable is missing or empty.")
        return

    resolved_speaker = speaker
    if not resolved_speaker or resolved_speaker == "default":
        try:
            from tts.provider import _provider_config_from_agent_schema
            cfg = _provider_config_from_agent_schema(agent_id)
            resolved_speaker = cfg.get("voice") or cfg.get("name") or speaker
        except Exception:
            pass

    target_lang = _resolve_language_code(preferred_language)
    sarvam_speaker = _resolve_speaker(resolved_speaker)
    clean_text = text.strip()
    # The sentence's emotion cue moves its speed and liveliness (tts/expression.py).
    from .expression import prosody_for
    feel = prosody_for(emotion)

    # Part 1.4: Payload Construction
    payload = {
        "inputs": [clean_text],
        "target_language_code": target_lang,
        "speaker": sarvam_speaker,
        "model": DEFAULT_MODEL,
        "pace": round(DEFAULT_PACE + feel.get("pace", 0.0), 2),
        "temperature": feel.get("temperature", DEFAULT_TEMPERATURE),
        "speech_sample_rate": SAMPLE_RATE,
        "enable_preprocessing": True,
    }

    # Part 1.3: Headers Configuration
    headers = {
        "api-subscription-key": api_key,
        "Content-Type": "application/json",
    }

    start_time = time.perf_counter()

    try:
        # Part 1.3: API Integration (REST POST)
        response = _session.post(
            SARVAM_TTS_ENDPOINT,
            json=payload,
            headers=headers,
            timeout=5.0,   # tightened from 8s — fail fast to unblock the pipeline
        )
        response.raise_for_status()

        # Part 1.5: Response Handling & Base64 Decoding
        data = response.json()
        audios = data.get("audios", [])
        if not audios:
            logger.error("[SarvamTTS] API returned empty 'audios' array.")
            return

        b64_audio = audios[0]
        raw_bytes = base64.b64decode(b64_audio)

        # Handle 44-byte WAV header container if present to yield raw binary PCM audio
        if raw_bytes.startswith(b"RIFF") and len(raw_bytes) > 44:
            pcm_bytes = raw_bytes[44:]
        else:
            pcm_bytes = raw_bytes

        ttfb_ms = (time.perf_counter() - start_time) * 1000.0
        logger.info(
            "[SarvamTTS] Synthesized %.1fms TTFB | %d PCM bytes | model=%s | lang=%s | speaker=%s",
            ttfb_ms,
            len(pcm_bytes),
            DEFAULT_MODEL,
            target_lang,
            sarvam_speaker,
        )

        for i in range(0, len(pcm_bytes), CHUNK_BYTES):
            yield pcm_bytes[i : i + CHUNK_BYTES]

    except requests.exceptions.HTTPError as http_err:
        logger.error("[SarvamTTS] HTTP Error (%s): %s", response.status_code, response.text)
    except requests.exceptions.Timeout:
        logger.error("[SarvamTTS] Request timed out calling Sarvam API after 8s.")
    except requests.exceptions.RequestException as req_err:
        logger.error("[SarvamTTS] Request failed: %s", req_err)
    except Exception as exc:
        logger.error("[SarvamTTS] Unexpected synthesis error: %s", exc, exc_info=True)
