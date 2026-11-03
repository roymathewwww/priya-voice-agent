"""
Speech-to-Speech (S2S) Module.

Provides end-to-end Speech-to-Speech models with integrated LLMs:
User Speech -> Unified S2S + LLM Engine -> Direct Voice Output
(No separate STT, LLM text, or TTS stages).
"""

from .s2s_engine import SpeechToSpeechEngine, S2SPipelineTask, create_s2s_engine

__all__ = ["SpeechToSpeechEngine", "S2SPipelineTask", "create_s2s_engine"]
