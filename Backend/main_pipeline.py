"""
Main Pipeline Logic — Unified End-to-End Speech-to-Speech (S2S) Pipeline.

This script executes the simple S2S pipeline:
  User Speech -> Complete S2S + LLM Model -> Direct Voice Output
  
Usage: python main_pipeline.py
"""

import asyncio
import logging
from dotenv import load_dotenv

from s2s.s2s_engine import create_s2s_engine, SpeechToSpeechEngine

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

async def run_agent():
    load_dotenv()
    
    logger.info("Initializing Pipecat S2S Voice Agent Pipeline...")
    logger.info("Pipeline Mode: End-to-End Speech-to-Speech (Integrated LLM)")
    
    s2s_engine = create_s2s_engine(provider="gemini")
    await s2s_engine.connect()
    logger.info("S2S Pipeline Ready for Direct Audio Input and Output.")
    await s2s_engine.close()

if __name__ == "__main__":
    try:
        asyncio.run(run_agent())
    except KeyboardInterrupt:
        logger.info("Agent shut down manually.")

