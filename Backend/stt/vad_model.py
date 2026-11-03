"""Neural voice-activity detection using Silero VAD.

Replaces raw RMS/energy-threshold heuristics with an actual trained speech
model. Silero VAD is tiny (~2MB) and runs in ~1ms per 32ms chunk on CPU, so
it's cheap enough to run on every incoming audio frame in the live pipeline.

Falls back to unavailable (`is_available() -> False`) if torch/silero-vad
aren't installed, so callers can drop back to energy-based VAD instead of
crashing.
"""

from __future__ import annotations

import logging

import numpy as np

logger = logging.getLogger(__name__)

try:
    import torch
    from silero_vad import load_silero_vad
    _SILERO_AVAILABLE = True
except ImportError:
    torch = None  # type: ignore[assignment]
    load_silero_vad = None  # type: ignore[assignment]
    _SILERO_AVAILABLE = False

SILERO_SAMPLE_RATE = 16000
SILERO_CHUNK_SAMPLES = 512  # required window size for the 16kHz model (32ms)


def is_available() -> bool:
    return _SILERO_AVAILABLE


class SileroVADSession:
    """One VAD model instance per audio stream (one per live call).

    Silero's scripted model keeps its recurrent state as internal buffers on
    the model object itself, so sharing one instance across concurrent calls
    would corrupt each call's state. A fresh instance per session keeps calls
    fully isolated; loading takes well under a second.
    """

    def __init__(self) -> None:
        if not _SILERO_AVAILABLE:
            raise RuntimeError("silero-vad / torch not installed")
        self._model = load_silero_vad()
        self._model.eval()

    def reset(self) -> None:
        self._model.reset_states()

    def speech_probability(self, pcm16_chunk: bytes) -> float | None:
        """Return the model's speech probability (0.0-1.0) for one 512-sample
        (32ms @ 16kHz) PCM16 mono chunk. Returns None for any other chunk
        size — the caller should fall back to energy-based VAD for that frame
        rather than mis-feeding the model a window it wasn't trained on."""
        samples = np.frombuffer(pcm16_chunk, dtype=np.int16)
        if samples.size != SILERO_CHUNK_SAMPLES:
            return None
        audio = torch.from_numpy(samples.astype(np.float32) / 32768.0)
        with torch.no_grad():
            prob = self._model(audio, SILERO_SAMPLE_RATE).item()
        return float(prob)
