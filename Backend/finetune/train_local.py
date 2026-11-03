"""
train_local.py
==============
Local fine-tuning script for the Priya (Suncity Apartments) voice agent.
Runs directly on your local machine using PyTorch and Hugging Face Transformers.

Features:
  - Automatically detects your GPU and configures optimal memory mapping.
  - Supports training on `data/priya_training_sample.jsonl` (fast test) or `data/priya_training_data.jsonl`.
  - Uses LoRA parameter-efficient fine-tuning (trains only ~160MB of adapter weights).
  - Saves the trained model directly to `Backend/finetune/output/priya_model_local/`.

Usage:
  # Quick test run on the sample dataset (~50 examples):
  python Backend/finetune/train_local.py --sample

  # Full training run:
  python Backend/finetune/train_local.py
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import torch

THIS_DIR = Path(__file__).resolve().parent
DATA_DIR = THIS_DIR / "data"
OUTPUT_DIR = THIS_DIR / "output" / "priya_model_local"
SAMPLE_DATA = DATA_DIR / "priya_training_sample.jsonl"
FULL_DATA = DATA_DIR / "priya_training_data.jsonl"


def get_optimal_device_settings():
    """Detect available compute and return memory-efficient loading arguments."""
    has_cuda = torch.cuda.is_available()
    if has_cuda:
        gpu_name = torch.cuda.get_device_name(0)
        vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024**3)
        print(f"[DEVICE] Detected NVIDIA GPU: {gpu_name} ({vram_gb:.1f} GB VRAM)")
        return {
            "device_map": "auto",
            "torch_dtype": torch.float16,
            "low_cpu_mem_usage": True,
        }
    else:
        print("[DEVICE] No CUDA GPU detected. Running on CPU (slower, for testing).")
        return {
            "device_map": "cpu",
            "torch_dtype": torch.float32,
            "low_cpu_mem_usage": True,
        }


def format_chat_prompt(instruction: str, user_input: str, output: str = "") -> str:
    """Format into standard Llama 3.1 chat template."""
    prompt = (
        f"<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n\n"
        f"{instruction}<|eot_id|><|start_header_id|>user<|end_header_id|>\n\n"
        f"{user_input}<|eot_id|><|start_header_id|>assistant<|end_header_id|>\n\n"
    )
    if output:
        prompt += f"{output}<|eot_id|>"
    return prompt


def load_dataset_records(file_path: Path) -> list[dict]:
    if not file_path.exists():
        raise FileNotFoundError(f"Dataset file not found at: {file_path}")
    records = []
    with file_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                records.append(json.loads(line))
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--sample",
        action="store_true",
        help="Train on the 50-example sample dataset for a fast local test.",
    )
    parser.add_argument(
        "--model-id",
        type=str,
        default="meta-llama/Meta-Llama-3.1-8B-Instruct",
        help="Base model to fine-tune (or local path).",
    )
    parser.add_argument(
        "--epochs",
        type=int,
        default=2,
        help="Number of training epochs.",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=1,
        help="Batch size per device.",
    )
    parser.add_argument(
        "--lr",
        type=float,
        default=2e-4,
        help="Learning rate for LoRA adapter.",
    )
    parser.add_argument(
        "--output-dir",
        type=str,
        default=str(OUTPUT_DIR),
        help="Directory to save the trained model.",
    )
    args = parser.parse_args()

    data_file = SAMPLE_DATA if args.sample else FULL_DATA
    print(f"\n[DATASET] Loading data from: {data_file}")
    records = load_dataset_records(data_file)
    print(f"[DATASET] Loaded {len(records)} examples.")

    device_settings = get_optimal_device_settings()
    out_path = Path(args.output_dir)
    out_path.mkdir(parents=True, exist_ok=True)

    print(f"\n[MODEL] Initializing tokenizer for: {args.model_id}")
    try:
        from transformers import AutoTokenizer, AutoModelForCausalLM
    except ImportError:
        print("\n[ERROR] 'transformers' is not installed in your current environment.")
        print("Install required packages with:")
        print("  pip install transformers peft accelerate bitsandbytes torch")
        sys.exit(1)

    tokenizer = AutoTokenizer.from_pretrained(args.model_id)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    print(f"[MODEL] Loading base model ({args.model_id})...")
    try:
        model = AutoModelForCausalLM.from_pretrained(
            args.model_id,
            **device_settings,
        )
    except Exception as exc:
        print(f"\n[NOTE] Could not load '{args.model_id}' directly: {exc}")
        print("Tip: If you downloaded 'priya_model_final' from Google Drive, you can pass:")
        print("  python train_local.py --model-id <path_to_priya_model_final>")
        sys.exit(1)

    # Attach LoRA adapters
    try:
        from peft import LoraConfig, get_peft_model, TaskType
        lora_config = LoraConfig(
            task_type=TaskType.CAUSAL_LM,
            r=16,
            lora_alpha=16,
            lora_dropout=0.05,
            target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
            bias="none",
        )
        model = get_peft_model(model, lora_config)
        print("\n[LORA] Trainable parameters:")
        model.print_trainable_parameters()
    except ImportError:
        print("[WARNING] 'peft' library not installed. Install with: pip install peft")
        sys.exit(1)

    # Prepare inputs
    texts = [
        format_chat_prompt(r["instruction"], r["input"], r["output"])
        for r in records
    ]
    encodings = tokenizer(
        texts,
        truncation=True,
        max_length=512,
        padding="max_length",
        return_tensors="pt",
    )

    labels = encodings["input_ids"].clone()
    # Mask padding tokens so loss is only computed on text
    labels[labels == tokenizer.pad_token_id] = -100

    dataset = torch.utils.data.TensorDataset(
        encodings["input_ids"],
        encodings["attention_mask"],
        labels,
    )
    dataloader = torch.utils.data.DataLoader(
        dataset,
        batch_size=args.batch_size,
        shuffle=True,
    )

    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr)
    model.train()

    print(f"\n[TRAINING] Starting local fine-tuning ({args.epochs} epochs)...")
    for epoch in range(1, args.epochs + 1):
        total_loss = 0.0
        for step, batch in enumerate(dataloader):
            input_ids, attention_mask, batch_labels = batch
            if torch.cuda.is_available():
                input_ids = input_ids.cuda()
                attention_mask = attention_mask.cuda()
                batch_labels = batch_labels.cuda()

            optimizer.zero_grad()
            outputs = model(
                input_ids=input_ids,
                attention_mask=attention_mask,
                labels=batch_labels,
            )
            loss = outputs.loss
            loss.backward()
            optimizer.step()

            total_loss += loss.item()
            if (step + 1) % 5 == 0 or (step + 1) == len(dataloader):
                avg = total_loss / (step + 1)
                print(f"  Epoch {epoch}/{args.epochs} | Step {step + 1}/{len(dataloader)} | Loss: {avg:.4f}")

    print(f"\n[SAVING] Saving fine-tuned LoRA model to: {out_path}")
    model.save_pretrained(str(out_path))
    tokenizer.save_pretrained(str(out_path))
    print(f"[COMPLETE] Model saved successfully at: {out_path}")


if __name__ == "__main__":
    main()
