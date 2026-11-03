import sys
import time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from tts.tts_edge import _resolve_voice_params, generate_speech_stream
import re

text = "Hello! Welcome to our premier real estate advisory. We have several beautiful 2BHK and 3BHK luxury apartments available in Jaipur and Jodhpur. Would you prefer a ready-to-move apartment or an under-construction project?"

print("--- Testing Monolithic Edge TTS ---")
t0 = time.perf_counter()
chunks = []
first_chunk_time = None
for chunk in generate_speech_stream(text, custom_voice="puck"):
    if chunk and first_chunk_time is None:
        first_chunk_time = time.perf_counter()
    chunks.append(chunk)
t_total = time.perf_counter() - t0
ttfb = (first_chunk_time - t0) if first_chunk_time else t_total
print(f"Monolithic TTFB: {ttfb*1000:.1f}ms | Total Time: {t_total*1000:.1f}ms | Chunks: {len(chunks)}")
