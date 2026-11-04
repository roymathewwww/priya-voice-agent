"""
LLM configuration constants.

All tunable parameters for the LLM (Groq) integration.
Change values here to adjust model, temperature, token limits, etc.
without touching any logic code.

Set GROQ_API_KEY via the environment variable:
  Windows:  $env:GROQ_API_KEY = "your_key_here"
  Linux:    export GROQ_API_KEY="your_key_here"
"""

import os
from dotenv import load_dotenv

load_dotenv() # Load variables from .env if it exists

# ── API ────────────────────────────────────────────────────────────────────────
GROQ_API_KEY: str = os.getenv("GROQ_API_KEY", "").strip()  # a pasted newline/space breaks every request

# ── Model ──────────────────────────────────────────────────────────────────────
# Available Groq models (fast, free-tier):
#   "qwen/qwen3.8-27b"        - fast, highly accurate, structured outputs & JSON mode
#   "groq/compound-mini"      - lightweight and fast
MODEL_NAME: str = os.getenv("LLM_MODEL_NAME", "qwen/qwen3.8-27b")
# Groq rate-limits each model separately (free tier: 8,000 tokens/min each). When the
# requested model is throttled, these take over at once instead of the call waiting it out.
FALLBACK_MODELS: list[str] = [
    m.strip() for m in os.getenv("LLM_FALLBACK_MODELS", "openai/gpt-oss-120b,openai/gpt-oss-20b").split(",") if m.strip()
]

# ── Generation Parameters ──────────────────────────────────────────────────────
TEMPERATURE: float = 0.40      # balanced, warm, and natural
MAX_TOKENS: int = 256          # dynamic length: allows complete answers up to ~100 words with closure
TOP_P: float = 0.9             # slight nucleus cap for consistency

# ── Retry & Timeout ────────────────────────────────────────────────────────────
REQUEST_TIMEOUT_S: int = 5     # per model attempt; a stuck call moves on to the next model
MAX_RETRIES: int = 2           # Number of retries on transient failure

# Runtime response shaping
MAX_HISTORY_MESSAGES: int = 12 # preserve recent turn context
# Hard ceiling only: the prompt varies length turn to turn (a quick line for a "yes", a fuller
# answer when they ask for detail). Override in .env with LLM_MAX_RESPONSE_SENTENCES / _WORDS.
MAX_RESPONSE_SENTENCES: int = int(os.getenv("LLM_MAX_RESPONSE_SENTENCES", "5"))  # allows rich 3-5 sentence answers
MAX_RESPONSE_WORDS: int = int(os.getenv("LLM_MAX_RESPONSE_WORDS", "120"))

# Set to False to route through full LangGraph pipeline for deep two-beat intelligence
ENABLE_SINGLE_CALL_FAST_PATH: bool = False

# Phrase-constrained LLM response composition
PHRASE_RESPONSE_MAX_TOKENS: int = 256
PHRASE_RESPONSE_TEMPERATURE: float = 0.70

# ── Supported Languages ────────────────────────────────────────────────────────
# Matches the STT module's language support
SUPPORTED_LANGUAGES: list[str] = ["en", "hi", "mr", "hinglish"]
DEFAULT_LANGUAGE: str = "en"

# ── Fine-tuned Priya model (optional) ────────────────────────────────────────
# See Backend/finetune/README.md. OFF by default — the pipeline keeps using
# Groq (llama-3.1-8b-instant / llama-3.3-70b-versatile) until you flip this on.
# Only the node-response path in llm_response_generator.py routes through this
# (that's the path llm_response_generator.py's docstring calls "the SOLE
# response path"); intent extraction and the legacy demo path stay on Groq.
USE_FINETUNED_MODEL: bool = os.getenv("USE_FINETUNED_MODEL", "false").strip().lower() == "true"

# "ollama"     — a local Ollama server serving your exported GGUF (free, needs a GPU machine)
# "hf_endpoint" — a Hugging Face Inference Endpoint serving your pushed model (paid, no local GPU)
FINETUNED_PROVIDER: str = os.getenv("FINETUNED_PROVIDER", "ollama")
FINETUNED_MODEL_NAME: str = os.getenv("FINETUNED_MODEL_NAME", "priya-llama")
FINETUNED_OLLAMA_URL: str = os.getenv("FINETUNED_OLLAMA_URL", "http://localhost:11434")
FINETUNED_HF_ENDPOINT_URL: str = os.getenv("FINETUNED_HF_ENDPOINT_URL", "")
FINETUNED_HF_TOKEN: str = os.getenv("HF_TOKEN", "").strip()
# How long to wait for the remote fine-tuned model before falling back to Groq.
# A Kaggle/Colab GPU behind a Cloudflare tunnel adds ~1s of network on top of generation.
FINETUNED_HF_TIMEOUT_S: float = float(os.getenv("FINETUNED_HF_TIMEOUT_S", "3.5"))
