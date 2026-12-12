"""LoRA training of Bielik on the dataset built by lex-runtime (bielik-training.ts).

Phases, each reported as a BIELIK_TRAIN:... line on stdout:
  TRAINING   LoRA on the Hugging Face weights (4-bit on a CUDA card when bitsandbytes is present)
  MERGING    LoRA merged into the base weights (full precision, on CPU when the card is too small)
  CONVERTING llama.cpp convert_hf_to_gguf.py, then llama-quantize to the chosen quantization

--check prints one JSON line: {"torch":..,"cuda":..,"gpu":GB,"missing":[...],"version":..,"executable":..}.
"""

import argparse
import glob
import importlib.util
import json
import math
import os
import shutil
import subprocess
import sys
import time

# Offline training: transformers 5 with "kernels" installed would fetch kernels-community/rotary from the
# Hub in from_pretrained (Bielik 3.2: ValueError, not in the local cache). torch's own rotary is used.
os.environ.setdefault("USE_HUB_KERNELS", "NO")

SAVE_EVERY_SECONDS = 20 * 60
# Validation examples used in each evaluation during a run.
EVAL_EXAMPLES = 400

REQUIRED = ["torch", "transformers", "peft", "datasets", "accelerate"]


def say(kind, **fields):
    body = ";".join(f"{key}={value}" for key, value in fields.items())
    print(f"BIELIK_TRAIN:{kind}" + (f":{body}" if body else ""), flush=True)


def check():
    import importlib.util

    missing = [name for name in REQUIRED if importlib.util.find_spec(name) is None]
    report = {"torch": "torch" not in missing, "cuda": False, "gpu": None, "missing": missing,
              "version": sys.version.split()[0], "executable": sys.executable}
    if report["torch"]:
        import torch

        report["cuda"] = bool(torch.cuda.is_available())
        if report["cuda"]:
            # 4-bit training on the card needs bitsandbytes; the preparation installs it.
            if importlib.util.find_spec("bitsandbytes") is None:
                missing.append("bitsandbytes")
            report["gpu"] = round(torch.cuda.get_device_properties(0).total_memory / 1024**3, 1)
    print(json.dumps(report))
    return 0


def find_tool(llama_dir, name):
    exe = name + (".exe" if os.name == "nt" else "")
    for pattern in (exe, f"build/bin/{exe}", f"build/bin/Release/{exe}", f"bin/{exe}", f"**/{exe}"):
        hits = glob.glob(os.path.join(llama_dir, pattern), recursive=True)
        if hits:
            return hits[0]
    return shutil.which(name)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--base")
    parser.add_argument("--data")
    parser.add_argument("--out")
    parser.add_argument("--llama-cpp")
    parser.add_argument("--epochs", type=float, default=1.0)
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--rank", type=int, default=16)
    parser.add_argument("--quant", default="Q4_K_M")
    parser.add_argument("--max-length", type=int, default=2048)
    parser.add_argument("--batch", type=int, default=1)
    parser.add_argument("--accumulate", type=int, default=16)
    # Continue an interrupted run in its folder: from the last finished stage, and within training
    # from the last checkpoint (saved every few percent of the steps).
    parser.add_argument("--resume", action="store_true")
    # "Tylko nowe" (bielik-training.ts): the LoRA of the last finished run on this base goes on
    # learning the new examples; without it a new adapter starts from the base weights (rebuild).
    parser.add_argument("--init-adapter")
    args = parser.parse_args()
    if args.check:
        return check()

    adapter_dir = os.path.join(args.out, "lora")
    merged_dir = os.path.join(args.out, "merged")
    f16 = os.path.join(args.out, "model-f16.gguf")
    final = os.path.join(args.out, f"bielik-lex.{args.quant}.gguf")
    done = lambda path: os.path.exists(path + ".complete")
    mark = lambda path: open(path + ".complete", "w").close()
    if args.resume and done(final):
        say("RESUME", stage="DONE")
        say("PHASE", phase="DONE")
        return 0
    if args.resume and done(f16):
        say("RESUME", stage="QUANTIZING")
        return quantize_stage(args, f16, final, mark)
    if args.resume and done(merged_dir):
        say("RESUME", stage="CONVERTING")
        return convert_stage(args, merged_dir, f16, final, mark)

    # Weights from an interrupted download: said before torch loads anything, with the missing files.
    missing = missing_weights(args.base)
    if missing:
        print("Brak plików modelu bazowego: " + ", ".join(missing[:6]), flush=True)
        say("ERROR", code="TRAIN_BASE_MODEL_INCOMPLETE")
        return 4

    import torch
    from datasets import load_dataset
    from peft import LoraConfig, PeftModel, get_peft_model, prepare_model_for_kbit_training
    from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainerCallback, TrainingArguments

    cuda = torch.cuda.is_available()
    if args.resume and done(adapter_dir):
        say("RESUME", stage="MERGING")
        tokenizer = AutoTokenizer.from_pretrained(args.base)
        merge_stage(args, torch, cuda, tokenizer, adapter_dir, merged_dir, mark)
        return convert_stage(args, merged_dir, f16, final, mark)

    say("PHASE", phase="TRAINING")
    tokenizer = AutoTokenizer.from_pretrained(args.base)
    if tokenizer.pad_token is None:
        tokenizer.pad_token = tokenizer.eos_token

    def encode(example):
        messages = example["messages"]
        if tokenizer.chat_template:
            prompt = tokenizer.apply_chat_template(messages[:-1], tokenize=False, add_generation_prompt=True)
        else:
            prompt = "".join(f"<|{m['role']}|>\n{m['content']}\n" for m in messages[:-1]) + "<|assistant|>\n"
        answer = messages[-1]["content"] + (tokenizer.eos_token or "")
        prompt_ids = tokenizer(prompt, add_special_tokens=False)["input_ids"]
        answer_ids = tokenizer(answer, add_special_tokens=False)["input_ids"]
        # An example longer than max_length would lose its answer (the end) and teach nothing: it is
        # left out (the routing prompt with the skill catalog is long), and counted.
        if len(prompt_ids) + len(answer_ids) > args.max_length:
            return {"input_ids": [], "attention_mask": [], "labels": []}
        ids = prompt_ids + answer_ids
        # Loss only on the answer: the model learns to answer, not to repeat the question.
        labels = [-100] * len(prompt_ids) + answer_ids
        return {"input_ids": ids, "attention_mask": [1] * len(ids), "labels": labels}

    files = {"train": os.path.join(args.data, "train.jsonl")}
    # Evaluated several times per run on at most this many validation examples (a full 2% of the RAG
    # set is thousands, hours on a slow card for each evaluation).
    if os.path.getsize(os.path.join(args.data, "valid.jsonl")) > 0:
        files["validation"] = os.path.join(args.data, "valid.jsonl")
    raw = load_dataset("json", data_files=files)
    data = raw.map(encode, remove_columns=raw["train"].column_names)
    before = {name: len(part) for name, part in data.items()}
    data = data.filter(lambda item: len(item["input_ids"]) > 0)
    for name, part in data.items():
        if before[name] != len(part):
            print(f"BIELIK_TRAIN:SKIPPED_TOO_LONG:{name}:{before[name] - len(part)}", flush=True)
    if "validation" in data and len(data["validation"]) > EVAL_EXAMPLES:
        data["validation"] = data["validation"].shuffle(seed=7).select(range(EVAL_EXAMPLES))

    def collate(batch):
        width = max(len(item["input_ids"]) for item in batch)
        pad = tokenizer.pad_token_id
        return {
            "input_ids": torch.tensor([item["input_ids"] + [pad] * (width - len(item["input_ids"])) for item in batch]),
            "attention_mask": torch.tensor([item["attention_mask"] + [0] * (width - len(item["attention_mask"])) for item in batch]),
            "labels": torch.tensor([item["labels"] + [-100] * (width - len(item["labels"])) for item in batch]),
        }

    quantized = False
    # Cards older than Ampere (RTX 20xx, T4) have no bf16: fp16 there.
    half = torch.bfloat16 if cuda and torch.cuda.is_bf16_supported() else torch.float16
    load = {"dtype": half if cuda else torch.float32}
    # transformers raises ImportError only inside from_pretrained, so bitsandbytes is checked here.
    if cuda and importlib.util.find_spec("bitsandbytes") is not None:
        try:
            from transformers import BitsAndBytesConfig

            load["quantization_config"] = BitsAndBytesConfig(load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=half)
            load["device_map"] = "auto"
            quantized = True
        except Exception:
            quantized = False
    if cuda:
        # TF32 matmuls on Ampere and newer: faster, the LoRA result is the same in practice.
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True
    # Free memory of the card before the model is loaded: what other programs left (user 2026-12-12: the
    # "free at start" read after loading, 4.5 GB of 12, looked like another program holding the card).
    free_before = None
    if cuda:
        try:
            free_before = torch.cuda.mem_get_info(0)[0]
        except Exception:
            pass
    model = AutoModelForCausalLM.from_pretrained(args.base, **load)
    report_device(torch, cuda, quantized, model, free_before)
    if quantized:
        model = prepare_model_for_kbit_training(model)
    targets = [name for name in ("q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj") if any(n.endswith(name) for n, _ in model.named_modules())]
    if args.init_adapter:
        # The earlier adapter's rank and target modules are kept (its config); --rank does not apply.
        say("CONTINUES", adapter=os.path.basename(os.path.dirname(args.init_adapter)))
        model = PeftModel.from_pretrained(model, args.init_adapter, is_trainable=True)
    else:
        model = get_peft_model(model, LoraConfig(r=args.rank, lora_alpha=args.rank * 2, lora_dropout=0.05, target_modules=targets, task_type="CAUSAL_LM"))

    steps_per_epoch = max(1, math.ceil(len(data["train"]) / (args.batch * args.accumulate)))
    total = max(1, math.ceil(steps_per_epoch * args.epochs))

    class Progress(TrainerCallback):
        def on_log(self, _args, state, _control, logs=None, **_kwargs):
            logs = logs or {}
            if "loss" in logs:
                say("STEP", step=state.global_step, total=total, loss=round(logs["loss"], 4))
            if "eval_loss" in logs:
                say("EVAL", loss=round(logs["eval_loss"], 4))

    class SaveByTime(TrainerCallback):
        # Every few percent of the steps can be days on a slow card: a checkpoint also every 20 minutes,
        # so an interrupted run loses at most that much.
        def __init__(self):
            self.last = time.monotonic()

        def on_step_end(self, _args, _state, control, **_kwargs):
            if time.monotonic() - self.last >= SAVE_EVERY_SECONDS:
                control.should_save = True
            return control

        def on_save(self, _args, _state, _control, **_kwargs):
            self.last = time.monotonic()

    checkpoints = os.path.join(args.out, "checkpoints")
    # Expert practice (QLoRA, Biderman et al. 2024 "LoRA Learns Less and Forgets Less", Unsloth's
    # guide): watch the validation loss during the run, not only at its end, and keep the best
    # checkpoint, so an overfitted end (more epochs, a small set) does not become the adapter.
    evaluate = "validation" in data
    save_steps, eval_steps = checkpoint_steps(total, evaluate)
    trainer = Trainer(
        model=model,
        args=TrainingArguments(
            output_dir=checkpoints,
            per_device_train_batch_size=args.batch,
            gradient_accumulation_steps=args.accumulate,
            num_train_epochs=args.epochs,
            learning_rate=args.lr,
            lr_scheduler_type="cosine",
            warmup_steps=max(1, int(total * 0.03)),
            # A small decay against overfitting (Unsloth: 0.01), the usual clipping.
            weight_decay=0.01,
            max_grad_norm=1.0,
            logging_steps=1,
            # About every 20% of the steps; a checkpoint at each, so the best one can be kept.
            eval_strategy="steps" if evaluate else "no",
            eval_steps=eval_steps,
            load_best_model_at_end=evaluate,
            metric_for_best_model="eval_loss",
            greater_is_better=False,
            # The last two checkpoints (and the best) kept; also one every 20 minutes (SaveByTime).
            save_strategy="steps",
            save_steps=save_steps,
            save_total_limit=2,
            bf16=cuda and half == torch.bfloat16,
            fp16=cuda and half == torch.float16,
            gradient_checkpointing=cuda,
            report_to=[],
            disable_tqdm=True,
        ),
        train_dataset=data["train"],
        eval_dataset=data.get("validation"),
        data_collator=collate,
        callbacks=[Progress(), SaveByTime()],
    )
    last = last_checkpoint(checkpoints) if args.resume else None
    if last:
        say("RESUME", stage="TRAINING", checkpoint=os.path.basename(last))
    say("STEP", step=0, total=total)
    trainer.train(resume_from_checkpoint=last)
    model.save_pretrained(adapter_dir)
    mark(adapter_dir)
    del trainer, model
    if cuda:
        torch.cuda.empty_cache()
    merge_stage(args, torch, cuda, tokenizer, adapter_dir, merged_dir, mark)
    return convert_stage(args, merged_dir, f16, final, mark)


def checkpoint_steps(total, evaluate):
    """
    (save_steps, eval_steps). With the best checkpoint kept (load_best_model_at_end) transformers wants
    save_steps a multiple of eval_steps (user 2026-12-12: "found 849, which is not a round multiple of
    3396": the evaluation was set to every 4 checkpoints, the reverse). Evaluating the validation set is
    long, so about every 20% of the steps, a checkpoint with each; without it, a checkpoint every 5%.
    A checkpoint by time (SaveByTime) in between is allowed: the rule is checked on these two only.
    """
    every = max(10, total // 20)
    if not evaluate:
        return every, every * 4
    return every * 4, every * 4


def report_device(torch, cuda, quantized, model, free_before=None):
    """One DEVICE line: where the model sits, so the panel can say why training is slow."""
    fields = {"cuda": int(bool(cuda)), "quantized": int(bool(quantized))}
    if cuda:
        props = torch.cuda.get_device_properties(0)
        fields["gpu"] = props.name.replace(";", " ").replace("=", " ")
        fields["vram"] = round(props.total_memory / 1024**3, 1)
        try:
            free, _total = torch.cuda.mem_get_info(0)
            fields["free"] = round(free / 1024**3, 1)
        except Exception:
            pass
        if free_before is not None:
            fields["freeBefore"] = round(free_before / 1024**3, 1)
        fields["bf16"] = int(bool(torch.cuda.is_bf16_supported()))
    placement = getattr(model, "hf_device_map", None) or {}
    # Layers that did not fit on the card: device_map "auto" puts them in RAM (cpu) or on disk.
    fields["offloaded"] = sum(1 for where in placement.values() if str(where) in ("cpu", "disk"))
    fields["layers"] = len(placement)
    say("DEVICE", **fields)


def missing_weights(target):
    def present(name):
        path = os.path.join(target, name)
        return os.path.isfile(path) and os.path.getsize(path) > 0

    if not present("config.json"):
        return ["config.json"]
    try:
        with open(os.path.join(target, "model.safetensors.index.json"), encoding="utf-8") as handle:
            shards = sorted(set(json.load(handle).get("weight_map", {}).values()))
    except (OSError, ValueError):
        shards = ["model.safetensors"]
    return [name for name in shards + ["tokenizer_config.json"] if not present(name)]


def last_checkpoint(folder):
    if not os.path.isdir(folder):
        return None
    found = [(int(name.split("-")[1]), os.path.join(folder, name)) for name in os.listdir(folder) if name.startswith("checkpoint-") and name.split("-")[1].isdigit()]
    return max(found)[1] if found else None


def merge_stage(args, torch, cuda, tokenizer, adapter_dir, merged_dir, mark):
    from peft import PeftModel
    from transformers import AutoModelForCausalLM

    say("PHASE", phase="MERGING")
    base = AutoModelForCausalLM.from_pretrained(args.base, dtype=torch.float16 if cuda else torch.float32, low_cpu_mem_usage=True)
    merged = PeftModel.from_pretrained(base, adapter_dir).merge_and_unload()
    merged.save_pretrained(merged_dir, safe_serialization=True)
    tokenizer.save_pretrained(merged_dir)
    mark(merged_dir)
    del merged, base


def convert_stage(args, merged_dir, f16, final, mark):
    say("PHASE", phase="CONVERTING")
    subprocess.run([sys.executable, os.path.join(args.llama_cpp, "convert_hf_to_gguf.py"), merged_dir, "--outfile", f16, "--outtype", "f16"], check=True)
    mark(f16)
    return quantize_stage(args, f16, final, mark)


def quantize_stage(args, f16, final, mark):
    say("PHASE", phase="CONVERTING")
    quantize = find_tool(args.llama_cpp, "llama-quantize")
    if not quantize:
        say("ERROR", code="TRAIN_QUANTIZE_MISSING")
        return 3
    subprocess.run([quantize, f16, final, args.quant], check=True)
    mark(final)
    os.remove(f16)
    for leftover in (f16 + ".complete",):
        if os.path.exists(leftover):
            os.remove(leftover)
    shutil.rmtree(os.path.join(args.out, "merged"), ignore_errors=True)
    say("PHASE", phase="DONE")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:  # reported to the app, which shows it in the panel
        print(f"{type(error).__name__}: {error}", file=sys.stderr, flush=True)
        say("ERROR", code="TRAIN_FAILED")
        sys.exit(2)
