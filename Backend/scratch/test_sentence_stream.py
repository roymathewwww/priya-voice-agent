import sys
import time
import re
import asyncio
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from tts.tts_edge import _resolve_voice_params, generate_speech_stream

text = "Hello! Welcome to our premier real estate advisory. We have several beautiful 2BHK and 3BHK luxury apartments available in Jaipur and Jodhpur. Would you prefer a ready-to-move apartment or an under-construction project?"

# Let's test sentence-by-sentence streaming
sentences = [s.strip() for s in re.split(r'(?<=[.!?])\s+', text) if s.strip()]
print(f"Sentences ({len(sentences)}): {sentences}")

def sentence_stream():
    for i, s in enumerate(sentences):
        t_start = time.perf_counter()
        count = 0
        first_chunk_t = None
        for chunk in generate_speech_stream(s, custom_voice="puck"):
            if chunk and first_chunk_t is None:
                first_chunk_t = time.perf_counter()
            count += 1
            yield chunk
        t_end = time.perf_counter()
        ttfb = (first_chunk_t - t_start) * 1000 if first_chunk_t else 0
        total = (t_end - t_start) * 1000
        print(f"  Sentence {i+1} TTFB: {ttfb:.1f}ms | Total: {total:.1f}ms | Chunks: {count}")

print("\n--- Testing Sentence Streaming ---")
t0 = time.perf_counter()
first_t = None
total_chunks = 0
for chunk in sentence_stream():
    if chunk and first_t is None:
        first_t = time.perf_counter()
    total_chunks += 1

total_elapsed = (time.perf_counter() - t0) * 1000
first_chunk_latency = (first_t - t0) * 1000 if first_t else 0
print(f"\nOverall First Audio Byte Latency: {first_chunk_latency:.1f}ms | Total Pipeline Duration: {total_elapsed:.1f}ms | Total Chunks: {total_chunks}")
