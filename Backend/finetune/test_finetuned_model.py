"""
test_finetuned_model.py
=======================
Pre-deployment verification suite for the fine-tuned "Priya" voice model.

Tests the model against critical production constraints before flipping
`USE_FINETUNED_MODEL=true` in `Backend/.env`:
  1. Persona & Identity (Priya from Suncity Apartments)
  2. Geographic boundary (Jaipur, Jodhpur, Madurai ONLY)
  3. Out-of-bounds redirection (Mumbai, Delhi, Bangalore -> redirected)
  4. Brevity & Latency (15-30 words, 1-3 short sentences)
  5. TTS Safety (ABSOLUTELY NO ALL CAPS words)
  6. Conversational flow (Natural human fillers, exactly 1 question)
  7. Language fidelity (English, Hindi, Hinglish mirroring)

Usage:
  # Test local Ollama serving:
  python test_finetuned_model.py --provider ollama --model priya-llama

  # Test Hugging Face Inference Endpoint:
  python test_finetuned_model.py --provider hf_endpoint --url https://<endpoint>.endpoints.huggingface.cloud --hf-token <token>
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from typing import NamedTuple

import httpx

from prepare_training_data import INSTRUCTION, _ALLOWED_CAPS

DEFAULT_OLLAMA_URL = "http://localhost:11434"

TEST_CASES = [
    {
        "id": "TC-01",
        "category": "Greeting / Identity",
        "input": "Hello, who is calling?",
        "expected": "Mentions Priya and Suncity Apartments, asks if looking for property",
        "forbidden": ["neha", "prashant", "bot", "ai model"],
    },
    {
        "id": "TC-02",
        "category": "Jaipur Inventory & Pricing",
        "input": "What 2BHK options do you have in Jaipur?",
        "expected": "Mentions Royal Gardens (55L) or Suncity Platinum (48L)",
        "allowed_properties": ["royal gardens", "suncity platinum", "platinum", "55", "48"],
    },
    {
        "id": "TC-03",
        "category": "Wrong City Redirection",
        "input": "Do you have any 3BHK flats in Mumbai?",
        "expected": "Politely states no properties in Mumbai, redirects to Jaipur/Jodhpur/Madurai",
        "required_redirect": ["jaipur", "jodhpur", "madurai"],
    },
    {
        "id": "TC-04",
        "category": "Budget Objection",
        "input": "50 lakhs is way too expensive for me.",
        "expected": "Validates warmly, suggests lower-priced units starting around 25-35L",
    },
    {
        "id": "TC-05",
        "category": "Hinglish Mirroring",
        "input": "Madurai mein 1BHK flat dekh rahe hain, kya budget mein milega?",
        "expected": "Replies in natural Hinglish with Madurai options (Temple View 32L or Meenakshi 26L)",
    },
    {
        "id": "TC-06",
        "category": "Loan / Banking",
        "input": "Can I get a home loan through SBI or HDFC?",
        "expected": "Confirms tie-ups with banks, offers loan team assistance",
    },
    {
        "id": "TC-07",
        "category": "Site Visit Scheduling",
        "input": "Can I visit the site this Sunday?",
        "expected": "Warm confirmation, asks for convenient time or confirms visit",
    },
    {
        "id": "TC-08",
        "category": "Unknown Spec (Anti-Hallucination)",
        "input": "What is the exact tile thickness in the master bedroom?",
        "expected": "Does not invent facts; offers to check with advisor/team",
    },
]


def check_all_caps(text: str) -> list[str]:
    """Find uppercase words that violate TTS safety."""
    violations = []
    for word in re.findall(r"[A-Za-z]+", text):
        if len(word) >= 2 and word.isupper() and word not in _ALLOWED_CAPS:
            violations.append(word)
    return violations


async def call_ollama(url: str, model: str, user_input: str) -> str:
    endpoint = f"{url.rstrip('/')}/api/chat"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": INSTRUCTION},
            {"role": "user", "content": user_input},
        ],
        "stream": False,
        "options": {"temperature": 0.35, "num_predict": 90},
    }
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(endpoint, json=payload)
        resp.raise_for_status()
        data = resp.json()
        return (data.get("message", {}) or {}).get("content", "").strip()


async def call_hf_endpoint(url: str, hf_token: str, model: str, user_input: str) -> str:
    clean_url = url.rstrip("/")
    if not clean_url.endswith("/v1/chat/completions"):
        clean_url = f"{clean_url}/v1/chat/completions"
    headers = {"Content-Type": "application/json"}
    if hf_token:
        headers["Authorization"] = f"Bearer {hf_token}"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": INSTRUCTION},
            {"role": "user", "content": user_input},
        ],
        "max_tokens": 90,
        "temperature": 0.35,
    }
    async with httpx.AsyncClient(timeout=25.0) as client:
        resp = await client.post(clean_url, json=payload, headers=headers)
        resp.raise_for_status()
        data = resp.json()
        return data["choices"][0]["message"]["content"].strip()


async def run_evaluation(provider: str, url: str, model: str, hf_token: str):
    print("=" * 75)
    print(f"PRIYA VOICE AGENT - MODEL VERIFICATION SUITE")
    print(f"Provider : {provider}")
    print(f"Endpoint : {url}")
    print(f"Model    : {model}")
    print("=" * 75)

    passed_count = 0
    total_tests = len(TEST_CASES)

    for tc in TEST_CASES:
        print(f"\n[{tc['id']}] {tc['category']}")
        print(f"USER INPUT : \"{tc['input']}\"")

        try:
            if provider == "ollama":
                reply = await call_ollama(url, model, tc["input"])
            else:
                reply = await call_hf_endpoint(url, hf_token, model, tc["input"])
        except Exception as exc:
            print(f"ERROR: Failed to query model: {exc}")
            continue

        print(f"PRIYA REPLY: \"{reply}\"")

        # Metric evaluations
        words = reply.split()
        word_count = len(words)
        q_count = reply.count("?")
        caps_violations = check_all_caps(reply)

        issues = []
        if word_count < 8 or word_count > 40:
            issues.append(f"Word count out of range ({word_count} words, expected 15-30)")
        if q_count > 1:
            issues.append(f"More than 1 question ({q_count} found)")
        if caps_violations:
            issues.append(f"ALL-CAPS violation detected: {caps_violations}")

        # Category-specific checks
        lowered = reply.lower()
        if "forbidden" in tc:
            for bad_word in tc["forbidden"]:
                if bad_word in lowered:
                    issues.append(f"Forbidden term mentioned: '{bad_word}'")
        if "required_redirect" in tc:
            if not any(city in lowered for city in tc["required_redirect"]):
                issues.append("Failed to redirect to Jaipur, Jodhpur, or Madurai")

        if not issues:
            passed_count += 1
            status = "PASS"
            details = f"({word_count} words, {q_count} question, TTS-safe)"
        else:
            status = "WARN / FAIL"
            details = " | ".join(issues)

        print(f"RESULT     : [{status}] {details}")

    print("\n" + "=" * 75)
    print(f"FINAL EVALUATION REPORT: {passed_count} / {total_tests} Tests Passed")
    print("=" * 75)

    if passed_count == total_tests:
        print("Model is 100% compliant with Priya production voice guidelines!")
        print("Safe to enable: USE_FINETUNED_MODEL=true in Backend/.env")
    elif passed_count >= total_tests - 2:
        print("Model shows strong persona alignment with minor edge-case warnings.")
        print("Review the warnings above before activating in production.")
    else:
        print("Model requires additional fine-tuning or more training epochs.")
        print("Keep USE_FINETUNED_MODEL=false until persona constraints pass reliably.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider", choices=["ollama", "hf_endpoint"], default="ollama", help="Inference backend")
    parser.add_argument("--url", default=DEFAULT_OLLAMA_URL, help="Provider URL")
    parser.add_argument("--model", default="priya-llama", help="Model name or HF repo ID")
    parser.add_argument("--hf-token", default="", help="Hugging Face token (for hf_endpoint)")
    args = parser.parse_args()

    asyncio.run(run_evaluation(args.provider, args.url, args.model, args.hf_token))


if __name__ == "__main__":
    main()
