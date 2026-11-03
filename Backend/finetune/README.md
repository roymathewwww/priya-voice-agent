# Priya (Suncity Apartments) Voice Agent Fine-Tuning Guide

This guide walks you through fine-tuning **Meta-Llama-3.1-8B-Instruct** using **Unsloth** and **LoRA** for the **Priya** voice agent, testing the model against strict voice synthesis constraints, and connecting it back into the live voice pipeline.

---

## 1. Pipeline Architecture Overview

| Component | Location | Role |
|---|---|---|
| **Curated Seed Generator** | `Backend/finetune/prepare_training_data.py` | Generates sample dataset (~50 examples) or mines call logs with strict quality gating |
| **Production Dataset Generator** | `Backend/finetune/generate_bulk_dataset.py` | Calibrated generator producing ~1,280 diverse, non-redundant training examples |
| **Dataset Files** | `Backend/finetune/data/*.jsonl` | Local JSONL files ready to upload to Google Drive |
| **Colab Training Notebook** | `Backend/finetune/train_priya_colab.ipynb` | Complete training notebook (Unsloth + LoRA Rank 16 + Drive export) |
| **Pre-Deployment Model Tester** | `Backend/finetune/test_finetuned_model.py` | CLI test suite evaluating persona, TTS safety, and brevity before production rollout |
| **Runtime Client** | `Backend/llm/finetuned_provider.py` | Inference adapter for Ollama or Hugging Face Inference Endpoint |
| **Runtime Switch** | `Backend/llm/config.py` | `USE_FINETUNED_MODEL=false` (keeps Groq active until verified) |

### Strict Production & TTS Constraints Enforced:
- **Geographic Boundary**: Suncity Apartments **ONLY** operates in **Jaipur, Jodhpur, and Madurai**. Inquiries about any other city are redirected.
- **Conversational Pacing & Fillers**: Natural fillers (`Umm`, `Ah`, `Well`, `Honestly`, `Listen`, `See`, `Achha`) with commas for speech pauses.
- **Brevity**: 1 to 3 short sentences (~15–30 words) with **exactly one question**.
- **TTS Safety (Zero ALL CAPS)**: **NEVER use ALL CAPS** for emphasis (all-caps causes TTS engines to spell out letters or distort audio). Common industry acronyms (`BHK`, `RERA`, `EMI`, `SBI`, `HDFC`, `ICICI`) are permitted.
- **Compact LoRA Output**: Exports a compact LoRA adapter (~150MB) or 4-bit GGUF, avoiding bulky 16GB models.

---

## 2. Step 1: Generate Training Data Locally

Open your terminal in the repository and navigate to `Backend/finetune`:

```bash
cd Backend/finetune
```

### Option A: Small Test Sample (~50 examples for a fast 5-minute Colab verification)
```bash
python prepare_training_data.py --sample
```
Output: `Backend/finetune/data/priya_training_sample.jsonl`

### Option B: Full Production Dataset (~1,280 high-quality examples)
```bash
python generate_bulk_dataset.py
```
Output: `Backend/finetune/data/priya_training_data.jsonl`

### Optional: Mining Real Call Logs (Opt-in with Strict Quality Filtering)
If you have new production call logs and want to extract genuine conversation turns:
```bash
python prepare_training_data.py --include-real-logs
```
> [!NOTE]
> The extractor automatically rejects legacy test personas (`Neha`, `Prashant`), foreign STT tokens (`gracias`, `ayudar`), repetitive fallback loops, and any turns violating the word count or ALL CAPS rules.

---

## 3. Step 2: Upload Dataset to Google Drive

1. Open your [Google Drive](https://drive.google.com).
2. Create a folder named:
   ```
   Priya_FineTune
   ```
3. Upload either:
   - `priya_training_sample.jsonl` (for quick sanity check)
   - `priya_training_data.jsonl` (for full training)
   into `Google Drive / Priya_FineTune/`.

---

## 4. Step 3: Train in Google Colab (with GPU)

1. Open [Google Colab](https://colab.research.google.com).
2. Click **File** -> **Upload notebook** -> select:
   ```
   Backend/finetune/train_priya_colab.ipynb
   ```
3. Enable GPU acceleration:
   - Go to **Runtime** -> **Change runtime type**.
   - Select **T4 GPU** (Free tier) or **A100 GPU** (Colab Pro).
   - Click **Save**.
4. Run the notebook cells from top to bottom:
   - **Cell 1**: Verify GPU is detected (`!nvidia-smi`).
   - **Cell 2**: Installs Unsloth and training dependencies.
   - **Cell 3**: Mounts Google Drive and connects to `/content/drive/MyDrive/Priya_FineTune`.
   - **Cell 4**: Loads `unsloth/Meta-Llama-3.1-8B-Instruct-bnb-4bit` (consumes only ~5.5GB VRAM).
   - **Cell 5**: Configures LoRA Rank 16 adapters on attention & MLP projections.
   - **Cell 6**: Loads your JSONL dataset (`USE_SAMPLE = True` for sample, or `False` for full dataset).
   - **Cell 7**: Runs `SFTTrainer` with response-only loss masking (`train_on_responses_only`), so the model only learns Priya's spoken replies.
   - **Cell 8**: Runs the interactive evaluation cell with 8 real estate test queries. Verify that the output meets word count limits and has **zero ALL-CAPS violations**.

---

## 5. Step 4: Save & Download the LoRA Adapter

In the notebook:
- **Cell 9**: Saves the trained LoRA adapter weights (~150MB) directly into:
  ```
  Google Drive / Priya_FineTune / priya_lora_adapter /
  ```
- **Downloading**:
  Open Google Drive in your browser, right-click the `priya_lora_adapter` folder, and click **Download**.
- **Optional GGUF Export (Cell 10)**:
  If you want to serve Priya locally using Ollama, run Cell 10 to export a quantized GGUF:
  ```python
  model.save_pretrained_gguf(f"{DRIVE_DIR}/priya_gguf", tokenizer, quantization_method="q4_k_m")
  ```

---

## 6. Step 5: Test the Trained Model Locally

Before switching production traffic away from Groq, verify your model using `test_finetuned_model.py`.

### If Serving with Ollama (Local):
1. Install [Ollama](https://ollama.ai).
2. Create a `Modelfile`:
   ```dockerfile
   FROM ./priya_gguf-unsloth.Q4_K_M.gguf
   ```
3. Build and start the model:
   ```bash
   ollama create priya-llama -f Modelfile
   ollama run priya-llama
   ```
4. Run the pre-deployment verification suite:
   ```bash
   python Backend/finetune/test_finetuned_model.py --provider ollama --model priya-llama
   ```

### If Serving with Hugging Face Inference Endpoints:
```bash
python Backend/finetune/test_finetuned_model.py --provider hf_endpoint --url <ENDPOINT_URL> --hf-token <YOUR_HF_TOKEN>
```

The script evaluates 8 critical test categories (greetings, Jaipur 2BHK pricing, Mumbai redirect, budget objections, Hinglish mirroring, loan queries, anti-hallucination) and prints an automated Pass/Fail report.

---

## 7. Step 6: Connect into the Voice Agent Runtime

The Voice Agent uses Groq by default. Only activate your fine-tuned model after the test suite passes.

In `Backend/.env`:

```bash
# 1. Flip the fine-tuned model flag to true
USE_FINETUNED_MODEL=true

# 2. Select provider ("ollama" or "hf_endpoint")
FINETUNED_PROVIDER=ollama
FINETUNED_MODEL_NAME=priya-llama
FINETUNED_OLLAMA_URL=http://localhost:11434

# If using Hugging Face Inference Endpoint instead:
# FINETUNED_PROVIDER=hf_endpoint
# FINETUNED_MODEL_NAME=your-username/priya-suncity-llama-3.1-8b-lora
# FINETUNED_HF_ENDPOINT_URL=https://<your-endpoint-id>.endpoints.huggingface.cloud
# HF_TOKEN=hf_xxxx
```

### Safety Fallback:
If Ollama or the HF Endpoint is unreachable or experiences latency timeouts, `finetuned_provider.py` catches the error and safely returns an empty string, allowing the voice loop to fall back to the node's template without dropping the call.
