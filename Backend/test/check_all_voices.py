"""
Test voice resolution across providers to ensure distinct Male and Female voices are returned.
"""

import os
import sys
from pathlib import Path

# Add Backend to python path
backend_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(backend_dir))

from tts.tts_edge import _resolve_voice as resolve_edge_voice
from tts.tts_smallest import _resolve_speaker as resolve_smallest_speaker
from tts.tts_sarvam import _resolve_speaker as resolve_sarvam_speaker
from tts.provider import _configured_provider, generate_speech_stream

def test_voice_resolution():
    print("=== Testing Voice Resolution ===")

    # 1. Edge TTS Male Voice Tests
    male_inputs = ["Puck", "Charon", "Fenrir", "Devansh", "Shubh", "Aditya", "Rohit", "Prabhat", "Guy", "Male", "Arjun"]
    for voice in male_inputs:
        resolved = resolve_edge_voice(preferred_language="en", custom_voice=voice)
        print(f"[Edge TTS Male] input='{voice}' -> resolved='{resolved}'")
        assert "Prabhat" in resolved or "Guy" in resolved or "Madhur" in resolved, f"Expected male voice for {voice}, got {resolved}"

    # 2. Edge TTS Female Voice Tests
    female_inputs = ["Kore", "Aoede", "Anika", "Shreya", "Neha", "Priya", "Divya", "Female"]
    for voice in female_inputs:
        resolved = resolve_edge_voice(preferred_language="en", custom_voice=voice)
        print(f"[Edge TTS Female] input='{voice}' -> resolved='{resolved}'")
        assert "Neerja" in resolved or "Swara" in resolved or "Jenny" in resolved, f"Expected female voice for {voice}, got {resolved}"

    # 3. Smallest AI Male Voice Tests
    smallest_male = resolve_smallest_speaker("Puck")
    print(f"[Smallest Male] input='Puck' -> resolved='{smallest_male}'")
    assert smallest_male == "devansh", f"Expected devansh, got {smallest_male}"

    # 4. Sarvam AI Male Voice Tests
    sarvam_male = resolve_sarvam_speaker("Puck")
    print(f"[Sarvam Male] input='Puck' -> resolved='{sarvam_male}'")
    assert sarvam_male == "aditya", f"Expected aditya, got {sarvam_male}"

    print("\n[SUCCESS] All voice resolution unit tests passed successfully!")

if __name__ == "__main__":
    test_voice_resolution()
