"""
TTS module powered by Microsoft Edge-TTS API.

Replaces local CPU-bound engine with a fully cloud-hosted API.
Features a charismatic Indian-English bilingual voice natively.
Latency target is immediate stream yield.
"""

from __future__ import annotations

import asyncio
import logging
import io
import time
import warnings
from collections import deque

import edge_tts
import numpy as np

from tts.config import EDGE_SPEECH_RATE
from metrics.provider_metrics import record_provider_metric

logger = logging.getLogger(__name__)
_tts_ttfb_samples = deque(maxlen=200)
_tts_total_samples = deque(maxlen=200)


def _percentile(values, percentile: float) -> float:
    """Return a simple nearest-rank percentile for small rolling samples."""
    if not values:
        return 0.0
    ordered = sorted(values)
    index = int(round((len(ordered) - 1) * percentile))
    return ordered[index]


def _record_tts_latency(
    *,
    provider: str,
    voice: str,
    ttfb_s: float,
    total_s: float,
    chunks: int,
    bytes_out: int,
) -> None:
    _tts_ttfb_samples.append(ttfb_s)
    _tts_total_samples.append(total_s)
    logger.info(
        "[TTS METRICS] provider=%s voice=%s ttfb_ms=%.1f total_ms=%.1f "
        "p50_total_ms=%.1f p95_total_ms=%.1f chunks=%d bytes=%d samples=%d",
        provider,
        voice,
        ttfb_s * 1000.0,
        total_s * 1000.0,
        _percentile(_tts_total_samples, 0.50) * 1000.0,
        _percentile(_tts_total_samples, 0.95) * 1000.0,
        chunks,
        bytes_out,
        len(_tts_total_samples),
    )
    record_provider_metric("tts_ttfb", provider, ttfb_s * 1000.0)
    record_provider_metric("tts_total", provider, total_s * 1000.0)

VOICE_CATALOG = {
    # Indian English & Regional Neural Voices
    "neerja": "en-IN-NeerjaExpressiveNeural",
    "prabhat": "en-IN-PrabhatNeural",
    "swara": "hi-IN-SwaraNeural",
    "madhur": "hi-IN-MadhurNeural",
    "aarohi": "mr-IN-AarohiNeural",
    "manohar": "mr-IN-ManoharNeural",
    "pallavi": "ta-IN-PallaviNeural",
    "valluvar": "ta-IN-ValluvarNeural",
    "shruti": "te-IN-ShrutiNeural",
    "mohan": "te-IN-MohanNeural",
    "tanishaa": "bn-IN-TanishaaNeural",
    "bashkar": "bn-IN-BashkarNeural",
    "dhwani": "gu-IN-DhwaniNeural",
    "niranjan": "gu-IN-NiranjanNeural",
    "sapna": "kn-IN-SapnaNeural",
    "gagan": "kn-IN-GaganNeural",
    "sobhana": "ml-IN-SobhanaNeural",
    "midhun": "ml-IN-MidhunNeural",
    "gul": "ur-IN-GulNeural",
    "salman": "ur-IN-SalmanNeural",

    # International English Neural Voices
    "ava": "en-US-AvaNeural",
    "andrew": "en-US-AndrewNeural",
    "emma": "en-US-EmmaNeural",
    "brian": "en-US-BrianNeural",
    "aria": "en-US-AriaNeural",
    "christopher": "en-US-ChristopherNeural",
    "guy": "en-US-GuyNeural",
    "jenny": "en-US-JennyNeural",
    "michelle": "en-US-MichelleNeural",
    "eric": "en-US-EricNeural",
    "roger": "en-US-RogerNeural",
    "steffan": "en-US-SteffanNeural",
    "ana": "en-US-AnaNeural",
    "ryan": "en-GB-RyanNeural",
    "thomas": "en-GB-ThomasNeural",
    "sonia": "en-GB-SoniaNeural",
    "libby": "en-GB-LibbyNeural",
    "maisie": "en-GB-MaisieNeural",
    "william": "en-AU-WilliamMultilingualNeural",
    "natasha": "en-AU-NatashaNeural",
    "wayne": "en-SG-WayneNeural",
    "luna": "en-SG-LunaNeural",
    "connor": "en-IE-ConnorNeural",
    "emily": "en-IE-EmilyNeural",
    "mitchell": "en-NZ-MitchellNeural",
    "molly": "en-NZ-MollyNeural",
    "luke": "en-ZA-LukeNeural",
    "leah": "en-ZA-LeahNeural",
    "liam": "en-CA-LiamNeural",
    "clara": "en-CA-ClaraNeural",

    # Gemini S2S Personas — COMPLETELY DISTINCT MODELS
    "puck": "en-IN-PrabhatNeural",             # Friendly Indian Male
    "charon": "en-US-ChristopherNeural",       # Deep Baritone US Male
    "fenrir": "en-US-GuyNeural",               # Powerful Expressive US Male
    "kore": "en-IN-NeerjaExpressiveNeural",    # Warm Indian Female
    "aoede": "en-US-AvaNeural",                # Soft Fluent US Female

    # Ultravox Personas — DISTINCT MODELS
    "mark": "en-US-AndrewNeural",              # Natural Warm US Male
    "terrence": "en-US-BrianNeural",           # Deep Dynamic US Male
    "jessica": "en-US-EmmaNeural",             # Fluent Executive US Female
    "olivia": "en-US-AriaNeural",              # Warm Friendly US Female

    # Smallest AI Male Personas — DISTINCT MODELS
    "devansh": "en-US-EricNeural",             # Youthful Sales Male
    "dhruv": "en-US-SteffanNeural",            # Calm Advisory Male
    "karan": "en-GB-ThomasNeural",             # Crisp British Male
    "arjun": "en-GB-RyanNeural",               # Sharp Financial Male
    "vivaan": "en-AU-WilliamMultilingualNeural", # Australian Friendly Male
    "atharv": "en-SG-WayneNeural",             # Asian Modern Male
    "veer": "en-IE-ConnorNeural",              # Irish Approachable Male
    "kunal": "en-NZ-MitchellNeural",           # NZ Crisp Male
    "wasim": "en-ZA-LukeNeural",               # South African Dynamic Male
    "siddharth": "en-CA-LiamNeural",           # Canadian Articulate Male
    "kaustubh": "bn-IN-BashkarNeural",         # Bengali/Indian Male
    "virat": "kn-IN-GaganNeural",              # Energetic Indian Male
    "yash": "gu-IN-NiranjanNeural",            # Professional Indian Male
    "chirag": "ta-IN-ValluvarNeural",          # Authoritative Indian Male
    "harsh": "te-IN-MohanNeural",              # Confident Indian Male
    "rajan": "ml-IN-MidhunNeural",             # Warm Indian Male

    # Smallest AI Female Personas — DISTINCT MODELS
    "anika": "en-IN-NeerjaNeural",             # Indian Conversational Female
    "divya": "en-GB-SoniaNeural",              # British Expressive Female
    "avni": "en-GB-LibbyNeural",               # British Warm Female
    "kavya": "en-GB-MaisieNeural",             # British Cheerful Female
    "naina": "en-AU-NatashaNeural",            # Australian Natural Female
    "nikita": "en-CA-ClaraNeural",             # Canadian Crisp Female
    "siya": "en-SG-LunaNeural",                # Asian Warm Female
    "aditi": "en-IE-EmilyNeural",              # Irish Gentle Female
    "maya": "en-NZ-MollyNeural",               # NZ Natural Female
    "rishika": "en-ZA-LeahNeural",             # South African Expressive Female
    "maithili": "mr-IN-AarohiNeural",          # Marathi/Indian Female
    "aisha": "en-US-AnaNeural",                # Youthful US Female

    # Sarvam AI Personas — DISTINCT MODELS
    "shubh": "hi-IN-MadhurNeural",             # Hindi/Indian Natural Male
    "aditya": "ur-IN-SalmanNeural",            # Deep Charismatic Indian Male
    "ashutosh": "en-US-RogerNeural",           # Senior Consultative Male
    "shreya": "en-US-JennyNeural",             # Professional US Female
    "ishita": "en-US-MichelleNeural",          # Dynamic Corporate Female

    # Generic & Keywords
    "rohit": "en-IN-PrabhatNeural",
    "priya": "en-IN-NeerjaExpressiveNeural",
    "neha": "bn-IN-TanishaaNeural",
    "rani": "ta-IN-PallaviNeural",
    "sarah": "te-IN-ShrutiNeural",
    "ananya": "gu-IN-DhwaniNeural",
    "tanvi": "kn-IN-SapnaNeural",
    "gargi": "ml-IN-SobhanaNeural",
    "simran": "ur-IN-GulNeural",
    "male": "en-IN-PrabhatNeural",
    "female": "en-IN-NeerjaExpressiveNeural",
    "man": "en-US-GuyNeural",
    "woman": "en-US-JennyNeural",
    "boy": "en-US-EricNeural",
    "girl": "en-US-AnaNeural",
}

# Persona acoustic profile definitions (Voice model, pitch modulation, rate modulation)
PERSONA_PROFILES: dict[str, dict] = {
    # ── Distinct Male Personas ─────────────────────────────────────────
    "puck": {
        "voice": "en-IN-PrabhatNeural",
        "pitch": "+3Hz",
        "rate": "+8%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "+3Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "+2Hz",
    },
    "fenrir": {
        "voice": "en-US-GuyNeural",
        "pitch": "-2Hz",
        "rate": "+10%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-4Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-3Hz",
    },
    "charon": {
        "voice": "en-US-ChristopherNeural",
        "pitch": "-12Hz",
        "rate": "-2%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-14Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-12Hz",
    },
    "mark": {
        "voice": "en-US-AndrewNeural",
        "pitch": "+0Hz",
        "rate": "+4%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "+0Hz",
    },
    "terrence": {
        "voice": "en-US-BrianNeural",
        "pitch": "-4Hz",
        "rate": "+6%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-5Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-4Hz",
    },
    "devansh": {
        "voice": "en-US-EricNeural",
        "pitch": "+2Hz",
        "rate": "+8%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "+1Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "+1Hz",
    },
    "dhruv": {
        "voice": "en-US-SteffanNeural",
        "pitch": "-1Hz",
        "rate": "+4%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-1Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-1Hz",
    },
    "arjun": {
        "voice": "en-GB-RyanNeural",
        "pitch": "-3Hz",
        "rate": "+5%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-3Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-3Hz",
    },
    "karan": {
        "voice": "en-GB-ThomasNeural",
        "pitch": "-6Hz",
        "rate": "+2%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-6Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-5Hz",
    },
    "vivaan": {
        "voice": "en-AU-WilliamMultilingualNeural",
        "pitch": "+1Hz",
        "rate": "+7%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "+1Hz",
    },
    "atharv": {
        "voice": "en-SG-WayneNeural",
        "pitch": "+0Hz",
        "rate": "+5%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "+0Hz",
    },
    "veer": {
        "voice": "en-IE-ConnorNeural",
        "pitch": "-2Hz",
        "rate": "+6%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-2Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-2Hz",
    },
    "kunal": {
        "voice": "en-NZ-MitchellNeural",
        "pitch": "-1Hz",
        "rate": "+5%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-1Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-1Hz",
    },
    "wasim": {
        "voice": "en-ZA-LukeNeural",
        "pitch": "-4Hz",
        "rate": "+6%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-5Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-4Hz",
    },
    "siddharth": {
        "voice": "en-CA-LiamNeural",
        "pitch": "+0Hz",
        "rate": "+5%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "+0Hz",
    },
    "kaustubh": {
        "voice": "bn-IN-BashkarNeural",
        "pitch": "-4Hz",
        "rate": "+4%",
        "gender": "male",
        "hi_voice": "bn-IN-BashkarNeural",
        "hi_pitch": "-4Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-4Hz",
    },
    "virat": {
        "voice": "kn-IN-GaganNeural",
        "pitch": "+2Hz",
        "rate": "+8%",
        "gender": "male",
        "hi_voice": "kn-IN-GaganNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "+2Hz",
    },
    "yash": {
        "voice": "gu-IN-NiranjanNeural",
        "pitch": "-2Hz",
        "rate": "+5%",
        "gender": "male",
        "hi_voice": "gu-IN-NiranjanNeural",
        "hi_pitch": "-2Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-2Hz",
    },
    "chirag": {
        "voice": "ta-IN-ValluvarNeural",
        "pitch": "-5Hz",
        "rate": "+3%",
        "gender": "male",
        "hi_voice": "ta-IN-ValluvarNeural",
        "hi_pitch": "-5Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-4Hz",
    },
    "harsh": {
        "voice": "te-IN-MohanNeural",
        "pitch": "-1Hz",
        "rate": "+6%",
        "gender": "male",
        "hi_voice": "te-IN-MohanNeural",
        "hi_pitch": "-1Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-1Hz",
    },
    "rajan": {
        "voice": "ml-IN-MidhunNeural",
        "pitch": "-3Hz",
        "rate": "+4%",
        "gender": "male",
        "hi_voice": "ml-IN-MidhunNeural",
        "hi_pitch": "-3Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-3Hz",
    },
    "shubh": {
        "voice": "hi-IN-MadhurNeural",
        "pitch": "+0Hz",
        "rate": "+6%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "+0Hz",
    },
    "aditya": {
        "voice": "ur-IN-SalmanNeural",
        "pitch": "-4Hz",
        "rate": "+5%",
        "gender": "male",
        "hi_voice": "ur-IN-SalmanNeural",
        "hi_pitch": "-4Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-4Hz",
    },
    "ashutosh": {
        "voice": "en-US-RogerNeural",
        "pitch": "-8Hz",
        "rate": "+1%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-8Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-8Hz",
    },
    "rohit": {
        "voice": "en-IN-PrabhatNeural",
        "pitch": "-2Hz",
        "rate": "+7%",
        "gender": "male",
        "hi_voice": "hi-IN-MadhurNeural",
        "hi_pitch": "-2Hz",
        "mr_voice": "mr-IN-ManoharNeural",
        "mr_pitch": "-2Hz",
    },

    # ── Distinct Female Personas ───────────────────────────────────────
    "kore": {
        "voice": "en-IN-NeerjaExpressiveNeural",
        "pitch": "+1Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+1Hz",
    },
    "anika": {
        "voice": "en-IN-NeerjaNeural",
        "pitch": "+2Hz",
        "rate": "+7%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+2Hz",
    },
    "priya": {
        "voice": "en-IN-NeerjaExpressiveNeural",
        "pitch": "-1Hz",
        "rate": "+5%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "-1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "-1Hz",
    },
    "aoede": {
        "voice": "en-US-AvaNeural",
        "pitch": "+3Hz",
        "rate": "+4%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+3Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+3Hz",
    },
    "jessica": {
        "voice": "en-US-EmmaNeural",
        "pitch": "+0Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+0Hz",
    },
    "olivia": {
        "voice": "en-US-AriaNeural",
        "pitch": "+2Hz",
        "rate": "+5%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+2Hz",
    },
    "shreya": {
        "voice": "en-US-JennyNeural",
        "pitch": "-1Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "-1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "-1Hz",
    },
    "ishita": {
        "voice": "en-US-MichelleNeural",
        "pitch": "+1Hz",
        "rate": "+7%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+1Hz",
    },
    "divya": {
        "voice": "en-GB-SoniaNeural",
        "pitch": "+0Hz",
        "rate": "+5%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+0Hz",
    },
    "avni": {
        "voice": "en-GB-LibbyNeural",
        "pitch": "+2Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+2Hz",
    },
    "kavya": {
        "voice": "en-GB-MaisieNeural",
        "pitch": "+3Hz",
        "rate": "+7%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+3Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+3Hz",
    },
    "naina": {
        "voice": "en-AU-NatashaNeural",
        "pitch": "+0Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+0Hz",
    },
    "nikita": {
        "voice": "en-CA-ClaraNeural",
        "pitch": "+1Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+1Hz",
    },
    "siya": {
        "voice": "en-SG-LunaNeural",
        "pitch": "+2Hz",
        "rate": "+5%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+2Hz",
    },
    "aditi": {
        "voice": "en-IE-EmilyNeural",
        "pitch": "+1Hz",
        "rate": "+4%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+1Hz",
    },
    "maya": {
        "voice": "en-NZ-MollyNeural",
        "pitch": "+2Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+2Hz",
    },
    "rishika": {
        "voice": "en-ZA-LeahNeural",
        "pitch": "+0Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+0Hz",
    },
    "maithili": {
        "voice": "mr-IN-AarohiNeural",
        "pitch": "+1Hz",
        "rate": "+5%",
        "gender": "female",
        "hi_voice": "mr-IN-AarohiNeural",
        "hi_pitch": "+1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+1Hz",
    },
    "aisha": {
        "voice": "en-US-AnaNeural",
        "pitch": "+4Hz",
        "rate": "+8%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+3Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+3Hz",
    },
    "swara": {
        "voice": "hi-IN-SwaraNeural",
        "pitch": "+0Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "hi-IN-SwaraNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+0Hz",
    },
    "neha": {
        "voice": "bn-IN-TanishaaNeural",
        "pitch": "+1Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "bn-IN-TanishaaNeural",
        "hi_pitch": "+1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+1Hz",
    },
    "rani": {
        "voice": "ta-IN-PallaviNeural",
        "pitch": "+0Hz",
        "rate": "+5%",
        "gender": "female",
        "hi_voice": "ta-IN-PallaviNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+0Hz",
    },
    "sarah": {
        "voice": "te-IN-ShrutiNeural",
        "pitch": "+0Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "te-IN-ShrutiNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+0Hz",
    },
    "ananya": {
        "voice": "gu-IN-DhwaniNeural",
        "pitch": "+1Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "gu-IN-DhwaniNeural",
        "hi_pitch": "+1Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+1Hz",
    },
    "tanvi": {
        "voice": "kn-IN-SapnaNeural",
        "pitch": "+2Hz",
        "rate": "+6%",
        "gender": "female",
        "hi_voice": "kn-IN-SapnaNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+2Hz",
    },
    "gargi": {
        "voice": "ml-IN-SobhanaNeural",
        "pitch": "+0Hz",
        "rate": "+5%",
        "gender": "female",
        "hi_voice": "ml-IN-SobhanaNeural",
        "hi_pitch": "+0Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+0Hz",
    },
    "simran": {
        "voice": "ur-IN-GulNeural",
        "pitch": "+2Hz",
        "rate": "+5%",
        "gender": "female",
        "hi_voice": "ur-IN-GulNeural",
        "hi_pitch": "+2Hz",
        "mr_voice": "mr-IN-AarohiNeural",
        "mr_pitch": "+2Hz",
    },
}

VOICE_MAP = {
    "en": "en-IN-NeerjaExpressiveNeural",
    "hi": "hi-IN-SwaraNeural",
    "hinglish": "en-IN-NeerjaExpressiveNeural",  # Bilingual voice
    "mr": "mr-IN-AarohiNeural"
}

MALE_VOICE_MAP = {
    "en": "en-IN-PrabhatNeural",
    "hi": "hi-IN-MadhurNeural",
    "hinglish": "en-IN-PrabhatNeural",
    "mr": "mr-IN-ManoharNeural"
}

DEFAULT_VOICE = VOICE_MAP["en"]

import re

MALE_KEYWORDS = {
    "puck", "charon", "fenrir", "mark", "terrence", "devansh", "dhruv",
    "vivaan", "atharv", "veer", "kunal", "wasim", "siddharth", "kaustubh",
    "virat", "yash", "chirag", "harsh", "rajan", "shubh", "aditya", "ashutosh",
    "rohit", "karan", "arjun", "prabhat", "madhur", "manohar", "guy", "andrew",
    "brian", "christopher", "eric", "roger", "steffan", "ryan", "thomas",
    "william", "wayne", "connor", "mitchell", "luke", "liam", "bashkar",
    "gagan", "niranjan", "valluvar", "mohan", "midhun", "salman", "male",
    "man", "boy", "local_male"
}


def _is_male_keyword(text: str) -> bool:
    """Check if text contains any male keyword as a distinct word."""
    if not text:
        return False
    words = set(re.findall(r'\b\w+\b', text.lower()))
    return bool(words & MALE_KEYWORDS)


def _indian_voice_for(preferred_language: str | None, *, is_male: bool) -> str:
    """Return a native Indian voice for the requested language and gender."""
    language = (preferred_language or "en").strip().lower().replace("_", "-")
    if language in {"mr", "mr-in", "marathi"}:
        return MALE_VOICE_MAP["mr"] if is_male else VOICE_MAP["mr"]
    if language in {"hi", "hi-in", "hindi"}:
        return MALE_VOICE_MAP["hi"] if is_male else VOICE_MAP["hi"]

    # Hinglish is commonly written in Latin script. The Indian-English voices
    # handle that mix more naturally than a Hindi-only voice does.
    return MALE_VOICE_MAP["en"] if is_male else VOICE_MAP["en"]


def _apply_indian_accent(
    voice: str,
    pitch: str,
    rate: str,
    *,
    preferred_language: str | None,
    target_key: str,
    gender: str | None = None,
) -> tuple[str, str, str]:
    """Keep persona pacing while guaranteeing an India-locale base voice.

    Saved agents may contain Gemini/Ultravox persona aliases or an old foreign
    Edge voice name. Those values still select gender, pitch, and pace, but the
    actual speaker is always an Indian English/Hindi/Marathi neural voice.
    """
    is_male = gender == "male"
    if gender not in {"male", "female"}:
        voice_without_suffix = re.sub(r"neural", "", voice, flags=re.IGNORECASE)
        is_male = _is_male_keyword(target_key) or _is_male_keyword(voice_without_suffix)

    native_voice = _indian_voice_for(preferred_language, is_male=is_male)
    if voice != native_voice:
        logger.debug(
            "[TTS] Indian accent policy mapped voice=%s to voice=%s persona=%s",
            voice,
            native_voice,
            target_key or "default",
        )

    # Large pitch shifts and very fast delivery make otherwise good voices
    # sound synthetic. Keep enough variation to distinguish personas while
    # staying close to each neural speaker's natural recording range.
    pitch_match = re.fullmatch(r"([+-]?\d+)Hz", pitch)
    if pitch_match:
        pitch_value = max(-5, min(4, int(pitch_match.group(1))))
        pitch = f"{pitch_value:+d}Hz"
    rate_match = re.fullmatch(r"([+-]?\d+)%", rate)
    if rate_match:
        rate_value = max(-2, min(6, int(rate_match.group(1))))
        rate = f"{rate_value:+d}%"

    return native_voice, pitch, rate


def _get_agent_name_for_voice(agent_id: str) -> str:
    """Look up the agent's display name from the DB or JSON schema for voice resolution."""
    if not agent_id or agent_id == "default":
        return ""
    try:
        import json as _json
        import os as _os
        import sqlite3 as _sqlite3
        from pathlib import Path as _Path

        # 1. Fast SQLite lookup
        backend_dir = _Path(__file__).resolve().parent.parent
        db_path = backend_dir / "db" / "platform.db"
        if db_path.exists():
            conn = _sqlite3.connect(str(db_path))
            conn.row_factory = _sqlite3.Row
            cur = conn.cursor()
            cur.execute("SELECT name, voice FROM agents WHERE id = ?", (agent_id,))
            row = cur.fetchone()
            conn.close()
            if row:
                if row["voice"]:
                    return str(row["voice"]).strip()
                if row["name"]:
                    return str(row["name"]).strip()

        # 2. JSON schema fallback
        json_path = backend_dir / "db" / "agents" / f"{agent_id}.json"
        if json_path.exists():
            with open(json_path, "r", encoding="utf-8") as f:
                data = _json.load(f)
                return data.get("voice", data.get("agent_name", data.get("name", ""))).strip()

        # 3. Domain registry fallback
        reg_path = backend_dir / "db" / "domain_registry.json"
        if reg_path.exists():
            with open(reg_path, "r", encoding="utf-8") as f:
                domains = _json.load(f)
                for dom in domains:
                    if dom.get("id") == agent_id:
                        return dom.get("voice") or dom.get("demo_agent_name") or ""
    except Exception:
        pass
    return ""


def _resolve_voice_params(
    preferred_language: str | None = None,
    agent_id: str = "default",
    custom_voice: str | None = None,
) -> tuple[str, str, str]:
    """
    Resolve distinct, persona-specific voice, pitch, and rate parameters.
    Returns: (voice_name, pitch_string, rate_string)
    """
    target_key = (custom_voice or "").strip().lower()
    if not target_key:
        target_key = _get_agent_name_for_voice(agent_id).lower()

    # 1. Check PERSONA_PROFILES first for exact persona match
    for persona, prof in PERSONA_PROFILES.items():
        if persona == target_key or re.search(r'\b' + re.escape(persona) + r'\b', target_key):
            language = (preferred_language or "en").strip().lower()
            if language in ("hi", "hindi", "hi-in") and prof.get("hi_voice"):
                params = (prof["hi_voice"], prof.get("hi_pitch", "+0Hz"), EDGE_SPEECH_RATE)
            elif language in ("mr", "marathi", "mr-in") and prof.get("mr_voice"):
                params = (prof["mr_voice"], prof.get("mr_pitch", "+0Hz"), EDGE_SPEECH_RATE)
            else:
                params = (prof["voice"], prof.get("pitch", "+0Hz"), EDGE_SPEECH_RATE)
            return _apply_indian_accent(
                *params,
                preferred_language=preferred_language,
                target_key=target_key,
                gender=prof.get("gender"),
            )

    # 2. Check explicit Neural voice pass-through
    if custom_voice and ("Neural" in custom_voice or "Neural" in custom_voice.capitalize()):
        return _apply_indian_accent(
            custom_voice.strip(),
            "+0Hz",
            EDGE_SPEECH_RATE,
            preferred_language=preferred_language,
            target_key=target_key,
        )

    # 3. Check VOICE_CATALOG
    if target_key in VOICE_CATALOG:
        v = VOICE_CATALOG[target_key]
        is_male = _is_male_keyword(target_key)
        return _apply_indian_accent(
            v,
            "+0Hz",
            EDGE_SPEECH_RATE,
            preferred_language=preferred_language,
            target_key=target_key,
            gender="male" if is_male else "female",
        )

    # 4. Check for partial matches in PERSONA_PROFILES or VOICE_CATALOG
    for persona, prof in PERSONA_PROFILES.items():
        if persona in target_key or target_key in persona:
            return _apply_indian_accent(
                prof["voice"],
                prof.get("pitch", "+0Hz"),
                EDGE_SPEECH_RATE,
                preferred_language=preferred_language,
                target_key=target_key,
                gender=prof.get("gender"),
            )

    # 5. Check for male indicators in target_key or agent_id
    if _is_male_keyword(target_key) or _is_male_keyword(agent_id):
        return _indian_voice_for(preferred_language, is_male=True), "-2Hz", EDGE_SPEECH_RATE

    # 6. Standard fallback by language (Female default)
    return _indian_voice_for(preferred_language, is_male=False), "+0Hz", EDGE_SPEECH_RATE


def _resolve_voice(
    preferred_language: str | None = None,
    agent_id: str = "default",
    custom_voice: str | None = None,
) -> str:
    """Resolve voice name for backwards compatibility."""
    voice, _, _ = _resolve_voice_params(preferred_language, agent_id, custom_voice)
    return voice


def generate_speech_stream(
    text: str,
    preferred_language: str | None = None,
    agent_id: str = "default",
    custom_voice: str | None = None,
    emotion: str | None = None,
):
    """
    Synchronous wrapper that yields PCM16 bytes chunks sequentially.
    Uses language-aware and agent-aware voice selection for unique agent sounds.
    `emotion` is the sentence's delivery cue ("excited", "sympathetic"...), voiced through
    speed, pitch and loudness since Edge has no emotion control.
    """
    if not text or not text.strip():
        yield b""
        return
    started_at = time.perf_counter()
    first_yield_at = None
    chunk_count = 0
    bytes_out = 0

    # Select distinct persona voice, pitch, and rate for this agent
    voice, pitch, rate = _resolve_voice_params(preferred_language, agent_id, custom_voice)
    volume = "+0%"
    from tts.expression import prosody_for
    feel = prosody_for(emotion)
    if feel:
        def _shift(value: str, delta: int, unit: str) -> str:
            match = re.fullmatch(rf"([+-]?\d+){unit}", value or "")
            return f"{(int(match.group(1)) if match else 0) + delta:+d}{unit}"
        rate = _shift(rate, feel["rate"], "%")
        pitch = _shift(pitch, feel["pitch"], "Hz")
        volume = _shift(volume, feel["volume"], "%")

    # ── Text normalisation for faster-paced speech ──────────────────────
    try:
        from tts.speech_formatter import optimize_for_tts
        text = optimize_for_tts(text)
    except Exception:
        logger.debug("speech_formatter unavailable, using raw text")

    try:
        import soundfile as sf
    except ImportError:
        logger.error("soundfile not installed. Please `pip install soundfile`.")
        yield b""
        return

    try:
        logger.info(f"[TTS] Started synthesis for text length: {len(text)}, voice: {voice}, pitch: {pitch}, rate: {rate}, volume: {volume}, emotion: {emotion or '-'}")
        communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, volume=volume)
        
        async def _collect_mp3():
            try:
                # ── SSL CERT FIX ──────────────────────────────────────────────────────
                # When running inside uvicorn's ThreadPoolExecutor the module-level
                # edge_tts._SSL_CTX can become stale or use the system cert store
                # which may not include Microsoft's intermediate CA.  Recreate it from
                # certifi on every call so we always have a fresh, correct context.
                import ssl as _ssl
                try:
                    import certifi as _certifi
                    _fresh_ctx = _ssl.create_default_context(cafile=_certifi.where())
                    edge_tts._SSL_CTX = _fresh_ctx  # patch module-level ctx
                except Exception:
                    pass  # if certifi is unavailable, let edge_tts use its own ctx
                # ─────────────────────────────────────────────────────────────────────
                audio_buffer = bytearray()
                async for chunk in communicate.stream():
                    if chunk["type"] == "audio":
                        audio_buffer.extend(chunk["data"])
                logger.info("[TTS] Edge TTS received mp3 stream of %d bytes", len(audio_buffer))
                return bytes(audio_buffer)
            except Exception as e:
                logger.exception("[TTS] Edge TTS _collect_mp3 failed internally: %s", e)
                return b""
        
        # Execute — always use asyncio.run() since this function is called
        # from a ThreadPoolExecutor where no event loop is running.
        mp3_bytes = asyncio.run(_collect_mp3())

        if not mp3_bytes:
            logger.error("[TTS] Edge TTS mp3_bytes is empty.")
            yield b""
            return

        # Decode MP3 to PCM using soundfile (which supports MP3 since v1.1.0)
        logger.info("[TTS] Decoding MP3 with soundfile...")
        try:
            with io.BytesIO(mp3_bytes) as mp3_file:
                # We explicitly specify the format to help soundfile
                data, samplerate = sf.read(mp3_file)
            logger.info("[TTS] Completed: Soundfile decoded MP3 to PCM. shape=%s samplerate=%d duration=%.2fs", data.shape, samplerate, len(data)/samplerate)
        except Exception as sfe:
            logger.exception("[TTS] ERROR: Soundfile sf.read failed internally! This often means libsndfile lacks MP3 support in the deployed OS. Error: %s", sfe)
            yield b""
            return

        # Force Mono if audio is stereo
        if data.ndim > 1:
            data = np.mean(data, axis=1)

        # Apply a 50ms fade-in and fade-out to prevent audio pops/clicks at start and end
        fade_samples = int(samplerate * 0.05)
        if len(data) > fade_samples * 2:
            fade_in = np.linspace(0, 1, fade_samples)
            fade_out = np.linspace(1, 0, fade_samples)
            data[:fade_samples] *= fade_in
            data[-fade_samples:] *= fade_out
        
        # Force to target 24000Hz for browser playback
        import scipy.signal
        import math
        target_sr = 24000
        if samplerate != target_sr:
            gcd = math.gcd(samplerate, target_sr)
            up = target_sr // gcd
            down = samplerate // gcd
            data = scipy.signal.resample_poly(data, up, down)

        # Clip values to prevent integer overflow distortion after resampling
        data = np.clip(data, -1.0, 1.0)

        # soundfile returns float arrays. Convert to PCM16.
        pcm16 = (data * 32767).astype(np.int16)
        pcm_bytes = pcm16.tobytes()

        # Yield in sensible chunks (e.g. 4096 bytes) for streaming
        chunk_size = 4096
        logger.info(f"[TTS] Audio Bytes Generated: {len(pcm_bytes)} bytes. Beginning chunking.")
        for i in range(0, len(pcm_bytes), chunk_size):
            chunk = pcm_bytes[i:i + chunk_size]
            if first_yield_at is None:
                first_yield_at = time.perf_counter()
            chunk_count += 1
            bytes_out += len(chunk)
            # logger.info("[TTS] Yielding PCM chunk %d, size %d", chunk_count, len(chunk))
            yield chunk
            
        logger.info(f"[TTS] Completed yielding {chunk_count} chunks, total bytes: {bytes_out}.")

        total_s = time.perf_counter() - started_at
        ttfb_s = (first_yield_at - started_at) if first_yield_at is not None else total_s
        _record_tts_latency(
            provider="edge",
            voice=voice,
            ttfb_s=ttfb_s,
            total_s=total_s,
            chunks=chunk_count,
            bytes_out=bytes_out,
        )

    except Exception as e:
        logger.exception("Edge TTS Cloud Generation failed: %s", e)
        yield b""
