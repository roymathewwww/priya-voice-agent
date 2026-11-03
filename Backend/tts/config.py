# ---------------------------------------------------------------------------
# TTS Configuration
# All tunable constants live here. No logic, no imports.
# ---------------------------------------------------------------------------

# ── Audio output ───────────────────────────────────────────────────────────
SAMPLE_RATE = 24000          # Hz — LiveKit and VoIP compatible
CHANNELS = 1                 # mono required for telephony

import os

# Percentage offset from neutral pace. "+0%" ensures natural, calm, and clear speaking pace.
EDGE_SPEECH_RATE = os.getenv("EDGE_SPEECH_RATE", "+0%")

# ── Text preprocessing ────────────────────────────────────────────────────
MAX_TEXT_LENGTH = 500         # characters — truncate beyond this

# ── Feature flags ─────────────────────────────────────────────────────────
ENABLE_LANGUAGE_AUTO_DETECT = True
MAX_SENTENCES = 2
SENTENCE_PAUSE_MS = 80
