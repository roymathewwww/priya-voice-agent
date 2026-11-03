"""Inference client for your fine-tuned Priya model (see Backend/finetune/).

Groq does not host custom/fine-tuned checkpoints for individual accounts, so
once you have a LoRA fine-tune of Llama 3.1 8B trained via
Backend/finetune/train_priya_colab.ipynb, it has to be served from somewhere
else. This module supports the two options documented in
Backend/finetune/README.md Phase 6:

  - "ollama":     a local Ollama server running your exported GGUF model.
  - "hf_endpoint": a Hugging Face Inference Endpoint hosting your pushed model.

It exposes `call_finetuned_model(...)` with the same signature/return shape as
`_async_call_groq_api()` in llm.py, so it's a drop-in swap — see the
USE_FINETUNED_MODEL flag in llm/config.py for how it's wired in.

This module is inert until you set USE_FINETUNED_MODEL=true; nothing here
runs in the default Groq-only setup.
"""

from __future__ import annotations

import logging
import time
from typing import Optional

import httpx

from llm import config as cfg

logger = logging.getLogger(__name__)

# Circuit breaker: when the remote model is unreachable (e.g. the Kaggle notebook stopped and
# its tunnel URL is gone), skip it for a while instead of paying a failed network call on
# every turn of every call. Groq answers in the meantime.
_DOWN_FOR_S = 60.0
_MAX_CONSECUTIVE_FAILURES = 2
_down_until = 0.0
_consecutive_failures = 0


def _record_success() -> None:
    global _consecutive_failures
    _consecutive_failures = 0


def _record_failure(exc: Exception) -> None:
    """Unreachable host -> open the breaker at once; slow replies -> after a couple in a row."""
    global _down_until, _consecutive_failures
    _consecutive_failures += 1
    unreachable = isinstance(exc, (httpx.ConnectError, httpx.ConnectTimeout))
    if unreachable or _consecutive_failures >= _MAX_CONSECUTIVE_FAILURES:
        _down_until = time.monotonic() + _DOWN_FOR_S
        _consecutive_failures = 0
        logger.warning(
            "Fine-tuned model %s; using Groq only for the next %.0fs. "
            "If the Kaggle notebook restarted, put its new URL in FINETUNED_HF_ENDPOINT_URL.",
            "is unreachable" if unreachable else "keeps failing",
            _DOWN_FOR_S,
        )


def is_temporarily_down() -> bool:
    return time.monotonic() < _down_until


async def _call_ollama(
    messages: list[dict[str, str]],
    *,
    max_tokens: int,
    temperature: float,
) -> str:
    """Call a local Ollama server (http://localhost:11434 by default)."""
    url = f"{cfg.FINETUNED_OLLAMA_URL.rstrip('/')}/api/chat"
    payload = {
        "model": cfg.FINETUNED_MODEL_NAME,
        "messages": messages,
        "stream": False,
        "options": {
            "temperature": temperature,
            "num_predict": max_tokens,
        },
    }
    try:
        async with httpx.AsyncClient(timeout=cfg.REQUEST_TIMEOUT_S + 10) as client:
            resp = await client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
            return (data.get("message", {}) or {}).get("content", "").strip()
    except Exception as exc:
        logger.error("Ollama call failed (%s): %s", url, exc)
        return ""


async def _call_hf_endpoint(
    messages: list[dict[str, str]],
    *,
    max_tokens: int,
    temperature: float,
) -> str:
    """Call a Hugging Face Inference Endpoint (OpenAI-compatible chat API)."""
    if not cfg.FINETUNED_HF_ENDPOINT_URL:
        logger.error("FINETUNED_HF_ENDPOINT_URL is not set — cannot call HF endpoint.")
        return ""

    url = cfg.FINETUNED_HF_ENDPOINT_URL.rstrip("/")
    if not url.endswith("/v1/chat/completions"):
        url = f"{url}/v1/chat/completions"

    headers = {"Content-Type": "application/json"}
    if cfg.FINETUNED_HF_TOKEN:
        headers["Authorization"] = f"Bearer {cfg.FINETUNED_HF_TOKEN}"

    payload = {
        "model": cfg.FINETUNED_MODEL_NAME,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
    }
    try:
        # Strict timeout so voice calls never freeze; falls back immediately to Groq
        async with httpx.AsyncClient(timeout=cfg.FINETUNED_HF_TIMEOUT_S) as client:
            resp = await client.post(url, json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
            raw_text = data["choices"][0]["message"]["content"].strip()
            # Clean markdown artifacts for voice synthesis
            import re
            cleaned = re.sub(r"[*#_`]", "", raw_text)
            cleaned = re.sub(r"\n+", " ", cleaned)
            cleaned = re.sub(r"\s+", " ", cleaned).strip()
            _record_success()
            return cleaned
    except Exception as exc:
        logger.warning("HF Inference Endpoint call failed or timed out (%s): %s", url, exc)
        _record_failure(exc)
        return ""


async def call_finetuned_model(
    messages: list[dict[str, str]],
    *,
    max_tokens: int,
    temperature: float,
    response_format: Optional[dict[str, str]] = None,
) -> str:
    """Route to whichever backend is configured. Falls back to "" on failure

    (caller — _async_call_groq_api in llm.py — should treat "" the same way
    it treats a Groq failure: fall back to Groq or the node's template response).
    """
    provider = cfg.FINETUNED_PROVIDER.lower()
    result = ""
    if is_temporarily_down():
        return ""  # recently unreachable: go straight to Groq without a network round trip
    if provider == "ollama":
        result = await _call_ollama(messages, max_tokens=max_tokens, temperature=temperature)
    elif provider == "hf_endpoint":
        result = await _call_hf_endpoint(messages, max_tokens=max_tokens, temperature=temperature)
    else:
        logger.error("Unknown FINETUNED_PROVIDER=%r (expected 'ollama' or 'hf_endpoint')", cfg.FINETUNED_PROVIDER)

    if result:
        # Strip markdown headings and bullet points for voice synthesis
        import re
        result = re.sub(r"^\s*[-*•]\s+", "", result, flags=re.MULTILINE)
        result = re.sub(r"[*#_`]", "", result)
        result = re.sub(r"\s+", " ", result).strip()
    return result


async def check_finetuned_health() -> bool:
    """Quick connectivity ping to the configured fine-tuned model provider."""
    provider = cfg.FINETUNED_PROVIDER.lower()
    try:
        if provider == "ollama":
            url = f"{cfg.FINETUNED_OLLAMA_URL.rstrip('/')}/api/tags"
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(url)
                return resp.status_code == 200
        elif provider == "hf_endpoint":
            if not cfg.FINETUNED_HF_ENDPOINT_URL:
                return False
            url = cfg.FINETUNED_HF_ENDPOINT_URL.rstrip("/")
            headers = {"Authorization": f"Bearer {cfg.FINETUNED_HF_TOKEN}"} if cfg.FINETUNED_HF_TOKEN else {}
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(url, headers=headers)
                return resp.status_code in (200, 404, 405)
    except Exception as exc:
        logger.debug("Health check failed for %s: %s", provider, exc)
        return False
    return False

