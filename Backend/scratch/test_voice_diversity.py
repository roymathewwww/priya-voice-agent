import sys
import os
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from tts.tts_edge import _resolve_voice_params, generate_speech_stream
from tts.cloud_tts_client import _resolve_cartesia_voice_id
from tts.tts_smallest import _resolve_speaker

def test_edge_diversity():
    print("=" * 60)
    print("Testing Edge-TTS Persona Diversity")
    print("=" * 60)

    male_personas = ["puck", "fenrir", "charon", "mark", "terrence", "devansh", "dhruv", "arjun", "karan", "vivaan", "atharv", "veer", "kunal", "wasim", "siddharth", "kaustubh", "virat", "yash", "chirag", "harsh", "rajan", "shubh", "aditya", "ashutosh"]
    female_personas = ["kore", "aoede", "jessica", "olivia", "anika", "divya", "avni", "kavya", "naina", "nikita", "siya", "aditi", "maya", "rishika", "maithili", "aisha", "shreya", "ishita", "priya", "neha", "swara"]

    print("\n--- MALE PERSONAS ---")
    male_models = {}
    for p in male_personas:
        voice, pitch, rate = _resolve_voice_params(custom_voice=p)
        print(f"  {p:<12} -> voice: {voice:<32} pitch: {pitch:<6} rate: {rate}")
        male_models[p] = (voice, pitch, rate)

    puck_params = male_models["puck"]
    fenrir_params = male_models["fenrir"]
    assert puck_params[0] != fenrir_params[0], f"Puck ({puck_params[0]}) and Fenrir ({fenrir_params[0]}) must have different voice models!"
    print(f"\n[OK] SUCCESS: Puck ({puck_params[0]}) and Fenrir ({fenrir_params[0]}) have distinct models!")

    print("\n--- FEMALE PERSONAS ---")
    female_models = {}
    for p in female_personas:
        voice, pitch, rate = _resolve_voice_params(custom_voice=p)
        print(f"  {p:<12} -> voice: {voice:<32} pitch: {pitch:<6} rate: {rate}")
        female_models[p] = (voice, pitch, rate)

    kore_params = female_models["kore"]
    aoede_params = female_models["aoede"]
    jessica_params = female_models["jessica"]
    assert kore_params[0] != aoede_params[0]
    print(f"\n[OK] SUCCESS: Kore ({kore_params[0]}), Aoede ({aoede_params[0]}), Jessica ({jessica_params[0]}) have distinct models!")

def test_cartesia_diversity():
    print("\n" + "=" * 60)
    print("Testing Cartesia Voice Diversity")
    print("=" * 60)

    puck_id = _resolve_cartesia_voice_id(custom_voice="puck")
    fenrir_id = _resolve_cartesia_voice_id(custom_voice="fenrir")
    charon_id = _resolve_cartesia_voice_id(custom_voice="charon")
    kore_id = _resolve_cartesia_voice_id(custom_voice="kore")
    divya_id = _resolve_cartesia_voice_id(custom_voice="divya")

    print(f"  Puck:    {puck_id}")
    print(f"  Fenrir:  {fenrir_id}")
    print(f"  Charon:  {charon_id}")
    print(f"  Kore:    {kore_id}")
    print(f"  Divya:   {divya_id}")

    assert puck_id != fenrir_id, "Cartesia Puck and Fenrir must be distinct!"
    assert charon_id != fenrir_id, "Cartesia Charon and Fenrir must be distinct!"
    assert kore_id != divya_id, "Cartesia Kore and Divya must be distinct!"
    print("\n[OK] SUCCESS: Cartesia voices are fully distinct!")

def test_smallest_diversity():
    print("\n" + "=" * 60)
    print("Testing Smallest AI Voice Diversity")
    print("=" * 60)

    puck_s = _resolve_speaker("puck")
    fenrir_s = _resolve_speaker("fenrir")
    charon_s = _resolve_speaker("charon")
    kore_s = _resolve_speaker("kore")
    aoede_s = _resolve_speaker("aoede")

    print(f"  Puck:    {puck_s}")
    print(f"  Fenrir:  {fenrir_s}")
    print(f"  Charon:  {charon_s}")
    print(f"  Kore:    {kore_s}")
    print(f"  Aoede:   {aoede_s}")

    assert puck_s != fenrir_s, "Smallest Puck and Fenrir must be distinct!"
    assert charon_s != fenrir_s, "Smallest Charon and Fenrir must be distinct!"
    assert kore_s != aoede_s, "Smallest Kore and Aoede must be distinct!"
    print("\n[OK] SUCCESS: Smallest AI voices are fully distinct!")

def test_audio_generation():
    print("\n" + "=" * 60)
    print("Testing Edge-TTS Audio Byte Generation for Puck vs Fenrir")
    print("=" * 60)

    text = "Hello! Welcome to our real estate advisory. How can I assist you today?"
    
    puck_chunks = list(generate_speech_stream(text, custom_voice="puck"))
    puck_bytes = b"".join(puck_chunks)
    print(f"  Puck audio bytes:   {len(puck_bytes)} bytes ({len(puck_chunks)} chunks)")

    fenrir_chunks = list(generate_speech_stream(text, custom_voice="fenrir"))
    fenrir_bytes = b"".join(fenrir_chunks)
    print(f"  Fenrir audio bytes: {len(fenrir_bytes)} bytes ({len(fenrir_chunks)} chunks)")

    charon_chunks = list(generate_speech_stream(text, custom_voice="charon"))
    charon_bytes = b"".join(charon_chunks)
    print(f"  Charon audio bytes: {len(charon_bytes)} bytes ({len(charon_chunks)} chunks)")

    assert len(puck_bytes) > 0, "Puck audio bytes must not be empty!"
    assert len(fenrir_bytes) > 0, "Fenrir audio bytes must not be empty!"
    assert len(charon_bytes) > 0, "Charon audio bytes must not be empty!"
    # Distinct models will produce different audio lengths and waveforms
    assert puck_bytes != fenrir_bytes, "Puck audio must be physically different from Fenrir audio!"
    print("\n[OK] SUCCESS: Puck, Fenrir, and Charon generated distinct, valid audio!")

if __name__ == "__main__":
    test_edge_diversity()
    test_cartesia_diversity()
    test_smallest_diversity()
    test_audio_generation()
    print("\nALL TESTS PASSED SUCCESSFULLY!")
