"""
run_local_priya.py
==================
Runs your fine-tuned Priya model locally on Windows or via API provider.

Supports two running modes:
  1. Interactive Chat (Terminal):
     Test Priya directly in your command prompt:
     python run_local_priya.py --provider groq            # Instant high-intelligence terminal chat
     python run_local_priya.py --model-path ./priya_model_final  # Local LoRA on top of Llama
     python run_local_priya.py --provider ollama         # Local Ollama serving

  2. Local HTTP Server:
     Serves an OpenAI-compatible /v1/chat/completions endpoint that the voice agent
     backend can call directly:
     python run_local_priya.py --serve --port 8000
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

THIS_DIR = Path(__file__).resolve().parent
INSTRUCTION = (
    "You are Priya, a senior, articulate, and wonderfully warm real estate advisor at Suncity Apartments, "
    "speaking on a live phone call. Suncity ONLY has properties in Jaipur, Jodhpur, and Madurai -- if the user "
    "names any other city, politely say so and ask if they would consider one of these three instead.\n\n"
    "ADAPTIVE CONVERSATIONAL INTELLIGENCE:\n"
    "- Adapt the length of your answer directly to what the user asks:\n"
    "  * For simple inputs (greetings, confirmations, 'yes', 'tomorrow 4pm', 'budget 50L'): Reply concisely (1 to 2 short sentences, 15-25 words), acknowledging warmly and moving forward.\n"
    "  * For informative questions (asking about amenities, pricing options, locations, project comparison, details): Provide an intelligent, comprehensive, and helpful answer (3 to 5 spoken sentences, up to ~60-90 words). Thoroughly answer their specific question FIRST with real estate facts, then follow up with a friendly question.\n"
    "- ALWAYS answer what the user asked directly. Never ignore or brush off their question.\n"
    "- Speak like a warm, expressive human: use natural conversational fillers (Umm, Ah, Well, Honestly, Listen, See, Achha) with commas for pacing. ABSOLUTELY NEVER say 'Wait...' or 'Wait a minute'.\n"
    "- Mirror the user's language -- reply in Hindi or Hinglish only if they speak a full coherent sentence in it, otherwise reply in English.\n"
    "- Never use markdown formatting (no asterisks, bolding, bullet points, headers) or ALL-CAPS words, as this is for spoken delivery.\n\n"
    "INVENTORY & AMENITIES:\n"
    "- Jaipur: 1BHK (Sunset Heights 35L, Pink City 28L with modular kitchen and security), 2BHK (Suncity Platinum 48L, Royal Gardens 55L with luxury clubhouse, pool, gym, kids park, power backup), 3BHK (Desert Bloom 95L, Suncity Palace 1.2Cr with Italian marble, private terrace, infinity pool).\n"
    "- Jodhpur: 1BHK (Blue Heaven 30L, Marwar Residency 25L), 2BHK (Sun City Central 50L, Oasis 42L), 3BHK (Royal Residency 1.5Cr, Thar Heights 1.1Cr).\n"
    "- Madurai: 1BHK (Temple View 32L, Meenakshi 26L), 2BHK (Suncity South 52L, Jasmine Court 45L), 3BHK (Heritage Towers 1.1Cr, Vaigai Greens 85L).\n"
    "- Approved home loan partners: SBI, HDFC, and ICICI Bank."
)


def format_prompt(user_input: str) -> str:
    return (
        f"<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n\n"
        f"{INSTRUCTION}<|eot_id|><|start_header_id|>user<|end_header_id|>\n\n"
        f"{user_input}<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n"
    )


def load_model_and_tokenizer(model_path: str, hf_token: str | None = None, device: str = "auto"):
    import torch
    from dotenv import load_dotenv
    from transformers import AutoTokenizer, AutoModelForCausalLM

    load_dotenv(THIS_DIR.parent / ".env")
    token = hf_token or os.getenv("HF_TOKEN") or os.getenv("HUGGING_FACE_HUB_TOKEN") or os.getenv("FINETUNED_HF_TOKEN")

    path = Path(model_path)
    if not path.exists():
        print(f"[ERROR] Model path does not exist: {path}")
        print("Please provide the path to your downloaded 'priya_model_final' or 'priya_merged_for_upload' folder.")
        sys.exit(1)

    print(f"[LOAD] Inspecting model folder: {path}...")
    is_lora_adapter = (path / "adapter_config.json").exists()

    tokenizer_source = path if (path / "tokenizer.json").exists() else "unsloth/meta-llama-3.1-8b-instruct-bnb-4bit"
    print(f"[LOAD] Loading tokenizer from: {tokenizer_source}...")
    try:
        tokenizer = AutoTokenizer.from_pretrained(str(tokenizer_source), token=token)
    except Exception as exc:
        print(f"[LOAD] AutoTokenizer fallback ({exc}), loading PreTrainedTokenizerFast...")
        from transformers import PreTrainedTokenizerFast
        tok_file = path / "tokenizer.json" if (path / "tokenizer.json").exists() else str(tokenizer_source)
        tokenizer = PreTrainedTokenizerFast(tokenizer_file=str(tok_file))

    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    has_cuda = torch.cuda.is_available()
    print(f"[LOAD] CUDA available: {has_cuda}")

    if has_cuda:
        vram_gb = torch.cuda.get_device_properties(0).total_memory / 1024**3
        print(f"[LOAD] GPU: {torch.cuda.get_device_name(0)} | VRAM: {vram_gb:.1f} GB")
    else:
        vram_gb = 0

    if device == "cpu" or (device == "auto" and (not has_cuda or vram_gb < 6.0)):
        if has_cuda and vram_gb < 6.0:
            print(f"[LOAD] GPU VRAM ({vram_gb:.1f} GB) is < 6.0 GB. Running in CPU mode to prevent memory exhaustion.")
        else:
            print("[LOAD] Running on CPU...")
        target_device = "cpu"
    else:
        print("[LOAD] Dispatching across GPU (auto)...")
        target_device = "auto"

    load_kwargs = {
        "device_map": target_device,
        "low_cpu_mem_usage": True,
    }
    if token:
        load_kwargs["token"] = token

    if is_lora_adapter:
        import json
        from peft import PeftModel
        with open(path / "adapter_config.json", "r", encoding="utf-8") as f:
            adapter_cfg = json.load(f)
        base_name = adapter_cfg.get("base_model_name_or_path") or "unsloth/meta-llama-3.1-8b-instruct-bnb-4bit"
        print(f"[LOAD] Detected LoRA adapter. Loading base Llama model: {base_name}...")
        base_model = AutoModelForCausalLM.from_pretrained(base_name, **load_kwargs)
        print(f"[LOAD] Attaching trained Priya LoRA adapter from {path} on top of base Llama model...")
        model = PeftModel.from_pretrained(base_model, str(path))
    else:
        print(f"[LOAD] Loading model weights directly from {path} with device_map='{target_device}'...")
        model = AutoModelForCausalLM.from_pretrained(str(path), **load_kwargs)

    model.eval()
    print("[LOAD] Model successfully loaded and ready for inference!")
    return model, tokenizer


def generate_reply_local(model, tokenizer, user_input: str) -> str:
    import torch
    prompt = format_prompt(user_input)
    inputs = tokenizer(prompt, return_tensors="pt")

    first_device = next(model.parameters()).device
    inputs = {k: v.to(first_device) for k, v in inputs.items()}

    with torch.no_grad():
        try:
            output_ids = model.generate(
                **inputs,
                max_new_tokens=180,  # dynamic length for rich property explanations
                do_sample=True,
                temperature=0.6,
                top_p=0.9,
                repetition_penalty=1.1,
                pad_token_id=tokenizer.eos_token_id,
            )
        except Exception as gen_err:
            print(f"[ERROR] Generation failed: {gen_err}")
            return "[Model error — see above]"

    new_tokens = output_ids[0][inputs["input_ids"].shape[1]:]
    reply = tokenizer.decode(new_tokens, skip_special_tokens=True).strip()
    return reply


def generate_reply_groq(user_input: str, history: list[dict[str, str]]) -> str:
    import groq
    from dotenv import load_dotenv
    load_dotenv(THIS_DIR.parent / ".env")
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        return "[Error: GROQ_API_KEY not found in .env]"

    client = groq.Groq(api_key=api_key)
    messages = [{"role": "system", "content": INSTRUCTION}]
    for h in history[-8:]:
        messages.append(h)
    messages.append({"role": "user", "content": user_input})

    completion = client.chat.completions.create(
        model=os.getenv("LLM_MODEL_NAME", "qwen/qwen3.8-27b"),
        messages=messages,
        temperature=0.45,
        max_tokens=250,
    )
    raw = completion.choices[0].message.content.strip()
    import re
    cleaned = re.sub(r"[*#_`]", "", raw)
    return cleaned.strip()


def generate_reply_ollama(user_input: str, history: list[dict[str, str]], model_name: str = "priya-llama") -> str:
    import httpx
    url = "http://localhost:11434/api/chat"
    messages = [{"role": "system", "content": INSTRUCTION}]
    for h in history[-8:]:
        messages.append(h)
    messages.append({"role": "user", "content": user_input})
    payload = {
        "model": model_name,
        "messages": messages,
        "stream": False,
        "options": {"temperature": 0.45, "num_predict": 250},
    }
    try:
        resp = httpx.post(url, json=payload, timeout=20.0)
        resp.raise_for_status()
        data = resp.json()
        return (data.get("message", {}) or {}).get("content", "").strip()
    except Exception as e:
        return f"[Ollama Error: {e}. Ensure Ollama is running and '{model_name}' is created.]"


def start_interactive_session(provider: str, model=None, tokenizer=None, ollama_model: str = "priya-llama"):
    print("\n" + "=" * 70)
    print(f"  PRIYA (SUNCITY APARTMENTS) - INTERACTIVE TERMINAL [{provider.upper()}]")
    print("  Intelligent, adaptive spoken responses. Type 'exit' to quit.")
    print("=" * 70 + "\n")

    history: list[dict[str, str]] = []
    while True:
        try:
            user_msg = input("You: ").strip()
            if not user_msg:
                continue
            if user_msg.lower() in {"exit", "quit", "q"}:
                print("Exiting session. Goodbye!")
                break

            if provider == "local":
                reply = generate_reply_local(model, tokenizer, user_msg)
            elif provider == "ollama":
                reply = generate_reply_ollama(user_msg, history, model_name=ollama_model)
            else:  # groq
                reply = generate_reply_groq(user_msg, history)

            history.append({"role": "user", "content": user_msg})
            history.append({"role": "assistant", "content": reply})
            print(f"\nPriya: {reply}\n")
        except (KeyboardInterrupt, EOFError):
            print("\nExiting session.")
            break


def start_http_server(provider: str, model=None, tokenizer=None, port: int = 8000):
    import uvicorn
    from fastapi import FastAPI
    from pydantic import BaseModel

    app = FastAPI(title="Priya Local LLM Service")

    class ChatMessage(BaseModel):
        role: str
        content: str

    class ChatCompletionRequest(BaseModel):
        model: str = "priya-llama"
        messages: list[ChatMessage]
        temperature: float = 0.40
        max_tokens: int = 150

    @app.post("/v1/chat/completions")
    async def chat_completions(req: ChatCompletionRequest):
        user_msg = ""
        history = []
        for m in req.messages:
            if m.role == "user":
                user_msg = m.content
            history.append({"role": m.role, "content": m.content})

        if provider == "local":
            reply = generate_reply_local(model, tokenizer, user_msg)
        else:
            reply = generate_reply_groq(user_msg, history)

        return {
            "choices": [
                {
                    "message": {
                        "role": "assistant",
                        "content": reply,
                    }
                }
            ]
        }

    print(f"\n[SERVER] Starting Priya API server on http://localhost:{port}")
    print(f"[SERVER] Endpoint ready: http://localhost:{port}/v1/chat/completions")
    uvicorn.run(app, host="0.0.0.0", port=port)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--provider",
        type=str,
        default="groq",
        choices=["groq", "local", "ollama"],
        help="Backend engine to power Priya ('groq' for instant high-intelligence 27B, 'local' for local PyTorch/Peft, 'ollama' for Ollama).",
    )
    parser.add_argument(
        "--model-path",
        type=str,
        default="./priya_model_final",
        help="Path to the directory containing model weights/adapter and tokenizer (used with --provider local).",
    )
    parser.add_argument(
        "--ollama-model",
        type=str,
        default="priya-llama",
        help="Ollama model name (used with --provider ollama).",
    )
    parser.add_argument(
        "--hf-token",
        type=str,
        default=None,
        help="Hugging Face access token (optional, defaults to .env HF_TOKEN).",
    )
    parser.add_argument(
        "--device",
        type=str,
        default="auto",
        choices=["auto", "cpu", "cuda"],
        help="Device to load model on ('auto' detects GPU VRAM, 'cpu', or 'cuda').",
    )
    parser.add_argument(
        "--serve",
        action="store_true",
        help="Run as an HTTP API server instead of interactive terminal.",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=8000,
        help="Port for the HTTP API server.",
    )
    args = parser.parse_args()

    model = None
    tokenizer = None

    if args.provider == "local":
        model, tokenizer = load_model_and_tokenizer(args.model_path, hf_token=args.hf_token, device=args.device)

    if args.serve:
        start_http_server(args.provider, model=model, tokenizer=tokenizer, port=args.port)
    else:
        start_interactive_session(args.provider, model=model, tokenizer=tokenizer, ollama_model=args.ollama_model)


if __name__ == "__main__":
    main()
