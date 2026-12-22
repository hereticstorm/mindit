#!/usr/bin/env python3
"""
mindit LoRA runner.

Real LoRA fine-tuning of an open-weight causal LM with PyTorch + PEFT.
Deterministic for a given (seed, data, hyperparameters) on the same machine.

Job JSON:
  baseModel       HF repo id or local path (e.g. HuggingFaceTB/SmolLM2-135M-Instruct)
  trainFile       jsonl with {"text": "..."} lines
  evalFile        jsonl with {"text": "..."} lines
  outputDir       directory for adapter/ and result.json
  seed            int
  hyperparameters: rank, alpha, learningRate, epochs, maxLength, maxSteps, targetModules, dropout

The script writes <outputDir>/result.json and <outputDir>/adapter/* (PEFT adapter).
It does not download anything except the requested base model/tokenizer from
Hugging Face, and never uploads anything.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import sys
import time
from pathlib import Path

import torch
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer


def load_texts(path: str) -> list[str]:
    texts: list[str] = []
    with open(path, "r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            item = json.loads(line)
            text = item.get("text") if isinstance(item, dict) else str(item)
            if isinstance(text, str) and text.strip():
                texts.append(text.strip())
    return texts


def set_seed(seed: int) -> None:
    random.seed(seed)
    torch.manual_seed(seed)


@torch.no_grad()
def evaluate(model, tokenizer, texts: list[str], max_length: int, device: str) -> dict:
    model.eval()
    total_loss = 0.0
    total_tokens = 0
    correct = 0
    samples = 0
    for text in texts:
        encoded = tokenizer(text, return_tensors="pt", truncation=True, max_length=max_length)
        input_ids = encoded["input_ids"].to(device)
        if input_ids.shape[1] < 2:
            continue
        outputs = model(input_ids=input_ids, labels=input_ids)
        # loss is mean over predicted tokens; weight it by token count
        tokens = input_ids.shape[1] - 1
        total_loss += float(outputs.loss.item()) * tokens
        total_tokens += tokens
        logits = outputs.logits[:, :-1, :]
        preds = logits.argmax(dim=-1)
        targets = input_ids[:, 1:]
        correct += int((preds == targets).sum().item())
        samples += 1
    if total_tokens == 0:
        return {"loss": 0.0, "perplexity": 1.0, "accuracy": 0.0, "samples": 0}
    loss = total_loss / total_tokens
    return {
        "loss": round(loss, 4),
        "perplexity": round(math.exp(min(loss, 50)), 3),
        "accuracy": round(correct / max(1, total_tokens), 4),
        "samples": samples,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--job", required=True)
    args = parser.parse_args()

    job = json.loads(Path(args.job).read_text(encoding="utf-8"))
    out_dir = Path(job["outputDir"])
    out_dir.mkdir(parents=True, exist_ok=True)

    started = time.time()
    seed = int(job.get("seed", 42))
    hp = job.get("hyperparameters", {}) or {}
    rank = int(hp.get("rank", 8))
    alpha = int(hp.get("alpha", 16))
    lr = float(hp.get("learningRate", 5e-4))
    epochs = int(hp.get("epochs", 1))
    max_length = int(hp.get("maxLength", 96))
    max_steps = int(hp.get("maxSteps", 48))
    dropout = float(hp.get("dropout", 0.05))
    target_modules = hp.get("targetModules") or ["q_proj", "v_proj"]
    base_model_name = job["baseModel"]
    device = "mps" if torch.backends.mps.is_available() else "cpu"

    train_texts = load_texts(job["trainFile"])
    eval_texts = load_texts(job["evalFile"])
    if not train_texts:
        raise SystemExit("train set is empty")
    if not eval_texts:
        eval_texts = train_texts[:1]

    print(f"[lora] device={device} base={base_model_name} train={len(train_texts)} eval={len(eval_texts)}", flush=True)
    print(f"[lora] rank={rank} alpha={alpha} lr={lr} epochs={epochs} maxSteps={max_steps} maxLength={max_length}", flush=True)

    set_seed(seed)
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))

    tokenizer = AutoTokenizer.from_pretrained(base_model_name)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    model = AutoModelForCausalLM.from_pretrained(base_model_name, dtype=torch.float32)
    model.to(device)
    total_parameters = sum(p.numel() for p in model.parameters())

    before = evaluate(model, tokenizer, eval_texts, max_length, device)
    print(f"[lora] eval before: {json.dumps(before)}", flush=True)

    lora_config = LoraConfig(
        task_type="CAUSAL_LM",
        r=rank,
        lora_alpha=alpha,
        lora_dropout=dropout,
        target_modules=list(target_modules),
        bias="none",
    )
    peft_model = get_peft_model(model, lora_config)
    trainable = sum(p.numel() for p in peft_model.parameters() if p.requires_grad)
    print(f"[lora] trainable params: {trainable:,} / {total_parameters:,}", flush=True)

    optimizer = torch.optim.AdamW([p for p in peft_model.parameters() if p.requires_grad], lr=lr, weight_decay=0.0)
    peft_model.train()

    rng = random.Random(seed)
    order = list(range(len(train_texts)))
    steps = 0
    log: list[dict] = []
    truncated = False
    # pre-tokenize so the loop is fast and deterministic
    encoded_examples = []
    for text in train_texts:
        encoded = tokenizer(text, return_tensors="pt", truncation=True, max_length=max_length)
        input_ids = encoded["input_ids"].to(device)
        if input_ids.shape[1] >= 2:
            encoded_examples.append((text, input_ids))

    for epoch in range(1, epochs + 1):
        rng.shuffle(order)
        epoch_loss = 0.0
        epoch_steps = 0
        for index in order:
            if steps >= max_steps:
                truncated = True
                break
            text, input_ids = encoded_examples[index]
            outputs = peft_model(input_ids=input_ids, labels=input_ids)
            loss = outputs.loss
            optimizer.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_([p for p in peft_model.parameters() if p.requires_grad], 1.0)
            optimizer.step()
            steps += 1
            epoch_steps += 1
            epoch_loss += float(loss.item())
            log.append({"step": steps, "epoch": epoch, "loss": round(float(loss.item()), 4), "chars": len(text)})
            if steps % 8 == 0 or steps == 1:
                print(f"[lora] step {steps}/{max_steps} epoch {epoch} loss {float(loss.item()):.4f}", flush=True)
        print(f"[lora] epoch {epoch} average train loss {epoch_loss / max(1, epoch_steps):.4f} ({epoch_steps} steps)", flush=True)
        if steps >= max_steps:
            break

    after = evaluate(peft_model, tokenizer, eval_texts, max_length, device)
    print(f"[lora] eval after: {json.dumps(after)}", flush=True)

    adapter_dir = out_dir / "adapter"
    peft_model.save_pretrained(str(adapter_dir), safe_serialization=True)
    result = {
        "format": "mindit-lora-run@1",
        "engine": "torch+peft",
        "versions": {"torch": torch.__version__, "transformers": __import__("transformers").__version__, "peft": __import__("peft").__version__},
        "device": device,
        "baseModel": base_model_name,
        "seed": seed,
        "hyperparameters": {
            "rank": rank,
            "alpha": alpha,
            "learningRate": lr,
            "epochs": epochs,
            "maxLength": max_length,
            "maxSteps": max_steps,
            "dropout": dropout,
            "targetModules": list(target_modules),
        },
        "trainSamples": len(train_texts),
        "evalSamples": len(eval_texts),
        "steps": steps,
        "truncatedByMaxSteps": truncated,
        "trainableParameters": trainable,
        "totalParameters": total_parameters,
        "metrics": {"before": before, "after": after, "improved": after["loss"] < before["loss"]},
        "history": log,
        "durationMs": int((time.time() - started) * 1000),
    }
    (out_dir / "result.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(f"[lora] done in {result['durationMs']} ms · improved={result['metrics']['improved']}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:  # noqa: BLE001
        print(f"[lora] FAILED: {type(error).__name__}: {error}", file=sys.stderr, flush=True)
        raise
