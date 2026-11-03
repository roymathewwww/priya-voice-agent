"""
s2s_pipeline.py — Main End-to-End Speech-to-Speech (S2S) Pipeline Execution Script.

Replaces separate STT -> LLM -> TTS chained components with a direct S2S pipeline:
User Speech -> Complete S2S + LLM Model -> Direct Voice Output

Usage: python s2s_pipeline.py
"""

import asyncio
import logging
from dotenv import load_dotenv

from s2s.s2s_engine import create_s2s_engine, SpeechToSpeechEngine

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("s2s_pipeline")


async def run_s2s_agent():
    load_dotenv()
    
    logger.info("================================================================")
    logger.info("Initializing End-to-End Speech-to-Speech (S2S) Model Pipeline...")
    logger.info("Architecture: User Speech -> Unified S2S + LLM -> Direct Voice")
    logger.info("Separate STT, LLM text, and TTS modules removed.")
    logger.info("================================================================")
    
    # 1. Initialize End-to-End S2S Model Engine (integrated LLM)
    s2s_engine: SpeechToSpeechEngine = create_s2s_engine(provider="gemini")
    await s2s_engine.connect()
    
    logger.info(f"S2S Engine successfully initialized (Model: {s2s_engine.model_name}).")
    logger.info("Ready for real-time speech input and direct voice output streaming.")
    
    await s2s_engine.close()


if __name__ == "__main__":
    try:
        asyncio.run(run_s2s_agent())
    except KeyboardInterrupt:
        logger.info("S2S Agent shut down manually.")
