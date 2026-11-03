"""
push_to_hub.py
==============
Memory-safe shard-by-shard merger and Hugging Face Hub uploader for the
fine-tuned "Priya" voice agent model (Suncity Apartments).

Loads base model shards from the local Hugging Face cache, merges LoRA
delta weights mathematically layer-by-layer (keeping RAM under 6 GB),
packages full tokenizers and configurations, and pushes directly to your
private repository on the Hugging Face Hub.

Usage:
  & "..\\.venv\\Scripts\\python.exe" push_to_hub.py
  & "..\\.venv\\Scripts\\python.exe" push_to_hub.py --repo-id roymathewwww/priya-suncity-llama3.1-8b
"""

from __future__ import annotations

import argparse
import gc
import json
import os
import shutil
import sys
import time
from pathlib import Path

import torch
from dotenv import load_dotenv
from huggingface_hub import HfApi, scan_cache_dir
from safetensors.torch import load_file, save_file

THIS_DIR = Path(__file__).resolve().parent
BACKEND_DIR = THIS_DIR.parent
load_dotenv(BACKEND_DIR / ".env")

DEFAULT_REPO_NAME = "roymathewwww/priya-suncity-llama3.1-8b"
BASE_MODEL_NAME = "meta-llama/Meta-Llama-3.1-8B-Instruct"

MODEL_CARD_CONTENT = """---
license: llama3.1
base_model: meta-llama/Meta-Llama-3.1-8B-Instruct
tags:
- text-generation-inference
- conversational
- llama-3
- peft
- lora
- real-estate
- voice-agent
language:
- en
- hi
pipeline_tag: text-generation
---

# Priya - Real Estate Voice Agent (Suncity Apartments)

This model is a fine-tuned version of **Meta-Llama-3.1-8B-Instruct** for live telephonic voice conversations.
It plays the role of **Priya**, a senior real estate advisor for **Suncity Apartments**.

## Key Persona & Behavioral Constraints
- **Geographic Scope**: Suncity Apartments exclusively owns properties in **Jaipur**, **Jodhpur**, and **Madurai**. Callers inquiring about other cities are redirected to one of these three.
- **Voice Pacing & Brevity**: Every reply is kept to 1–3 short sentences (15–30 words) with exactly one question to facilitate low-latency natural turn-taking.
- **Natural Fillers**: Uses expressive human discourse markers (*Umm, Ah, Well, Honestly, Listen, See, Achha*) for lifelike speech synthesis.
- **TTS Safe**: Never generates ALL-CAPS acronyms or shouting tokens that disrupt text-to-speech prosody.
- **Language Mirroring**: Fluent in Indian English and natural Hinglish/Hindi based on user conversational cues.

## Serving on Hugging Face Inference Endpoints
- **Container**: Text Generation Inference (TGI)
- **Hardware**: 1x Nvidia A10G (24 GB) or 1x Nvidia L4
- **Endpoint API**: OpenAI-compatible `/v1/chat/completions`
"""


def find_base_model_snapshot() -> Path:
    """Find local snapshot path for Meta-Llama-3.1-8B-Instruct in HF cache."""
    cache = scan_cache_dir()
    for repo in cache.repos:
        if repo.repo_id == BASE_MODEL_NAME:
            for rev in repo.revisions:
                snap_path = rev.snapshot_path
                idx_file = snap_path / "model.safetensors.index.json"
                if idx_file.exists():
                    return snap_path
    raise FileNotFoundError(
        f"Base model '{BASE_MODEL_NAME}' not found in local Hugging Face cache. "
        f"Please run a quick fetch or check cache."
    )


def merge_and_stage_model(
    adapter_dir: Path,
    base_snapshot_dir: Path,
    staging_dir: Path,
    scale: float = 1.0,
):
    """Merges LoRA adapter into base model shards with low RAM overhead."""
    staging_dir.mkdir(parents=True, exist_ok=True)
    adapter_file = adapter_dir / "adapter_model.safetensors"
    if not adapter_file.exists():
        raise FileNotFoundError(f"Adapter weights not found at: {adapter_file}")

    print(f"[STAGE 1/4] Loading LoRA adapter weights from: {adapter_file.name}...")
    adapter = load_file(str(adapter_file))
    print(f"            Loaded {len(adapter)} adapter tensors.")

    base_index_file = base_snapshot_dir / "model.safetensors.index.json"
    with open(base_index_file, "r", encoding="utf-8") as f:
        base_index_data = json.load(f)

    weight_map = base_index_data["weight_map"]
    shards = sorted(list(set(weight_map.values())))
    print(f"[STAGE 2/4] Base model has {len(shards)} shards to process.")

    total_merged_weights = 0

    for i, shard_name in enumerate(shards, 1):
        src_shard_path = base_snapshot_dir / shard_name
        dest_shard_path = staging_dir / shard_name
        print(f"\n  Processing shard {i}/{len(shards)}: {shard_name} ({src_shard_path.stat().st_size / 1e9:.2f} GB)...")

        t0 = time.time()
        base_shard = load_file(str(src_shard_path))
        merged_shard = {}
        shard_lora_count = 0

        for key, w_base in base_shard.items():
            if key.endswith(".weight"):
                base_prefix = key[:-7]  # remove .weight
                la_key = f"base_model.model.{base_prefix}.lora_A.weight"
                lb_key = f"base_model.model.{base_prefix}.lora_B.weight"

                if la_key in adapter and lb_key in adapter:
                    lora_a = adapter[la_key].float()
                    lora_b = adapter[lb_key].float()
                    delta = (lora_b @ lora_a) * scale
                    w_merged = (w_base.float() + delta).to(w_base.dtype)
                    merged_shard[key] = w_merged
                    shard_lora_count += 1
                else:
                    merged_shard[key] = w_base
            else:
                merged_shard[key] = w_base

        total_merged_weights += shard_lora_count
        print(f"  Shard {i}: Merged {shard_lora_count} LoRA layers. Saving to staging...")
        save_file(merged_shard, str(dest_shard_path))

        # Explicit cleanup to keep RAM under 6 GB
        del base_shard, merged_shard
        gc.collect()
        torch.cuda.empty_cache() if torch.cuda.is_available() else None
        print(f"  Shard {i} completed in {time.time() - t0:.1f}s.")

    print(f"\n[STAGE 2/4 COMPLETE] Merged a total of {total_merged_weights} LoRA weight matrices.")

    # Stage 3: Copy index and configurations
    print("\n[STAGE 3/4] Copying configurations, tokenizers, and chat templates...")
    with open(staging_dir / "model.safetensors.index.json", "w", encoding="utf-8") as f:
        json.dump(base_index_data, f, indent=2)

    # Copy tokenizer files from adapter dir
    tokenizer_files = [
        "tokenizer.json",
        "tokenizer_config.json",
        "chat_template.jinja",
        "config.json",
        "generation_config.json",
    ]
    for fname in tokenizer_files:
        src = adapter_dir / fname
        if src.exists():
            shutil.copy2(src, staging_dir / fname)
            print(f"  Copied {fname}")
        else:
            base_src = base_snapshot_dir / fname
            if base_src.exists():
                shutil.copy2(base_src, staging_dir / fname)
                print(f"  Copied {fname} (from base model)")

    # Write Model Card
    with open(staging_dir / "README.md", "w", encoding="utf-8") as f:
        f.write(MODEL_CARD_CONTENT)
    print("  Created README.md (Model Card)")


def upload_to_hub(staging_dir: Path, repo_id: str, hf_token: str, private: bool = True):
    """Uploads the staged model folder to Hugging Face Hub."""
    print(f"\n[STAGE 4/4] Authenticating with Hugging Face Hub...")
    api = HfApi(token=hf_token)
    user_info = api.whoami()
    print(f"            Authenticated as: @{user_info['name']}")

    print(f"            Ensuring repository '{repo_id}' exists (private={private})...")
    api.create_repo(repo_id=repo_id, private=private, exist_ok=True, repo_type="model")

    print(f"            Beginning upload of staged model ({staging_dir})...")
    print("            This uploads ~16 GB in resumable chunks. Please wait...")

    api.upload_folder(
        folder_path=str(staging_dir),
        repo_id=repo_id,
        repo_type="model",
        commit_message="Upload fine-tuned Priya Llama 3.1 8B merged weights",
    )
    print(f"\n[SUCCESS] Successfully pushed merged model to: https://huggingface.co/{repo_id}")


def main():
    parser = argparse.ArgumentParser(description="Merge LoRA and push to Hugging Face Hub.")
    parser.add_argument("--adapter-path", default=str(THIS_DIR / "priya_model_final"), help="Path to LoRA adapter folder")
    parser.add_argument("--repo-id", default=DEFAULT_REPO_NAME, help="Target Hugging Face repository ID")
    parser.add_argument("--staging-dir", default=str(THIS_DIR / "priya_merged_for_upload"), help="Local staging folder")
    parser.add_argument("--hf-token", default=None, help="Hugging Face Access Token")
    parser.add_argument("--skip-merge", action="store_true", help="Skip merging if staging folder already contains shards")
    parser.add_argument("--cleanup", action="store_true", help="Delete local staging folder after upload")
    args = parser.parse_args()

    hf_token = args.hf_token or os.getenv("HF_TOKEN")
    if not hf_token:
        print("[ERROR] Hugging Face token not found. Set HF_TOKEN in .env or pass --hf-token.")
        sys.exit(1)

    adapter_path = Path(args.adapter_path)
    staging_path = Path(args.staging_dir)

    print("=" * 75)
    print("PRIYA VOICE AGENT - MERGE & PUSH TO HUGGING FACE HUB")
    print(f"Adapter path   : {adapter_path}")
    print(f"Target Repo ID : {args.repo_id}")
    print(f"Staging path   : {staging_path}")
    print("=" * 75)

    base_snapshot = find_base_model_snapshot()
    print(f"Found cached base model at:\n  {base_snapshot}\n")

    if not args.skip_merge:
        merge_and_stage_model(
            adapter_dir=adapter_path,
            base_snapshot_dir=base_snapshot,
            staging_dir=staging_path,
        )
    else:
        print("[SKIP] Skipping merge step as requested. Using existing staging folder.")

    upload_to_hub(
        staging_dir=staging_path,
        repo_id=args.repo_id,
        hf_token=hf_token,
        private=True,
    )

    if args.cleanup:
        print(f"\nCleaning up local staging directory: {staging_path}...")
        shutil.rmtree(staging_path, ignore_errors=True)
        print("Cleanup complete.")

    print("\n" + "=" * 75)
    print("ALL STAGES COMPLETE!")
    print(f"Model is live at: https://huggingface.co/{args.repo_id}")
    print("=" * 75)


if __name__ == "__main__":
    main()
