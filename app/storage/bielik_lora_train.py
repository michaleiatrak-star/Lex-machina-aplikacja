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
# The options a run was started with (run folder): a resumed run keeps them, as its checkpoints hold
# the optimizer's state and the order of its batches.
OPTIONS_FILE = "lex-train-options.json"
# Runs started before these options existed (0.2.50 and older): one example per step, 32-bit AdamW.
LEGACY_OPTIONS = {"version": 1, "doubleQuant": False, "optim": "adamw_torch", "tokenBudget": 0}
# What fitting the batch to the card leaves free: the allocator's fragmentation, the evaluation, cuBLAS
# workspaces. A Windows driver may move what does not fit to RAM (shared GPU memory, several times
# slower; user 2026-12-12), but with the driver's sysmem fallback off, or its share used up, it fails
# with CUDA out of memory instead (user 2026-12-14: step 1891 of 16932, 903 MB reserved but unallocated,
# 10.3 GB allocated on 12 GB). 0.7 GB did not cover that fragmentation.
FIT_RESERVE_BYTES = 1.1 * 1024**3
FIT_RESERVE_SHARE = 0.09
# A logit position of an answer (vocabulary values in bf16, their float copy, its gradient and the
# softmax): about 14 bytes per vocabulary entry.
LOGIT_BYTES_PER_VALUE = 14
# Answer positions whose vocabulary logits are computed at once (answer_loss_trainer._chunked_loss).
LOGIT_CHUNK = 256
# Passes that ran out of card memory and were left out before the run is stopped as failed.
OOM_SKIP_SHARE = 0.01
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
    from datasets import Dataset, load_dataset
    from peft import LoraConfig, PeftModel, get_peft_model, prepare_model_for_kbit_training
    from transformers import AutoModelForCausalLM, AutoTokenizer, Trainer, TrainerCallback, TrainingArguments

    AnswerLossTrainer = answer_loss_trainer(Trainer, torch)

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
            return {"input_ids": [], "attention_mask": [], "labels": [], "length": 0, "answer": 0}
        ids = prompt_ids + answer_ids
        # Loss only on the answer: the model learns to answer, not to repeat the question.
        labels = [-100] * len(prompt_ids) + answer_ids
        # The lengths kept apart: reading them from input_ids made every token of 277 000 examples a
        # Python object, ~15 GB of RAM and many minutes at 100% CPU with the card idle (user 2026-12-12).
        return {"input_ids": ids, "attention_mask": [1] * len(ids), "labels": labels, "length": len(ids), "answer": len(answer_ids)}

    files = {"train": os.path.join(args.data, "train.jsonl")}
    # Evaluated several times per run on at most this many validation examples (a full 2% of the RAG
    # set is thousands, hours on a slow card for each evaluation).
    if os.path.getsize(os.path.join(args.data, "valid.jsonl")) > 0:
        files["validation"] = os.path.join(args.data, "valid.jsonl")
    raw = load_dataset("json", data_files=files)
    data = raw.map(encode, remove_columns=raw["train"].column_names)
    before = {name: len(part) for name, part in data.items()}
    data = data.filter(lambda length: length > 0, input_columns=["length"])
    for name, part in data.items():
        if before[name] != len(part):
            print(f"BIELIK_TRAIN:SKIPPED_TOO_LONG:{name}:{before[name] - len(part)}", flush=True)
    if "validation" in data and len(data["validation"]) > EVAL_EXAMPLES:
        data["validation"] = data["validation"].shuffle(seed=7).select(range(EVAL_EXAMPLES))

    def collate(batch):
        # A packed row names its examples by index (pack_rows); the validation set is not packed.
        if "rows" in batch[0]:
            batch = [examples[index] for item in batch for index in item["rows"]]
        width = max(len(item["input_ids"]) for item in batch)
        pad = tokenizer.pad_token_id
        return {
            "input_ids": torch.tensor([item["input_ids"] + [pad] * (width - len(item["input_ids"])) for item in batch]),
            "attention_mask": torch.tensor([item["attention_mask"] + [0] * (width - len(item["attention_mask"])) for item in batch]),
            "labels": torch.tensor([item["labels"] + [-100] * (width - len(item["labels"])) for item in batch]),
        }

    checkpoints = os.path.join(args.out, "checkpoints")
    options = run_options(args, cuda and importlib.util.find_spec("bitsandbytes") is not None, checkpoints)
    quantized = False
    # Cards older than Ampere (RTX 20xx, T4) have no bf16: fp16 there.
    half = torch.bfloat16 if cuda and torch.cuda.is_bf16_supported() else torch.float16
    load = {"dtype": half if cuda else torch.float32}
    # transformers raises ImportError only inside from_pretrained, so bitsandbytes is checked here.
    if cuda and importlib.util.find_spec("bitsandbytes") is not None:
        try:
            from transformers import BitsAndBytesConfig

            # Nested quantization: 0.4 bit a parameter less (transformers' bitsandbytes guide), ~0.55 GB
            # for 11B, at no cost in quality.
            load["quantization_config"] = BitsAndBytesConfig(
                load_in_4bit=True, bnb_4bit_quant_type="nf4", bnb_4bit_compute_dtype=half, bnb_4bit_use_double_quant=options["doubleQuant"]
            )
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

    examples = data["train"]
    per_step = args.batch * args.accumulate
    batch, accumulate = args.batch, args.accumulate
    # A resumed run does not measure the card again: the free memory of its start is shown (it read "? GB").
    say("OPTIONS", version=options["version"], budget=options["tokenBudget"], fitted=int(bool(options.get("fitted"))), **({"free": options["fitFree"]} if options.get("fitFree") else {}))
    if options.get("fit"):
        # A new run: as many tokens in one pass as the card holds without spilling into RAM, measured
        # once and kept in the run folder (a resumed run must make the same rows).
        lengths = list(examples["length"])
        answers = sum(examples["answer"])
        if options["version"] >= 4:
            options["tokenBudget"], options["logitCost"], options["fitFree"] = fit_token_budget(torch, model, args.max_length, options["optim"], lengths, 0.0, exact_logits=True)
        else:
            options["tokenBudget"] = fit_token_budget(torch, model, args.max_length, options["optim"], lengths, answers / max(1, sum(lengths)))
        options["fit"] = False
        options["fitted"] = True
        save_options(args, options)
    if options["tokenBudget"] and options["version"] >= 4:
        # An example longer than the budget cannot go to the card at all: it ran out of memory there
        # (0.2.56 assumed the driver would move it to RAM). Left out and counted, validation too.
        budget = options["tokenBudget"]
        for name in list(data.keys()):
            before_count = len(data[name])
            data[name] = data[name].filter(lambda length: length <= budget, input_columns=["length"])
            if len(data[name]) != before_count:
                say("SKIPPED_OVER_BUDGET", part=name, count=before_count - len(data[name]), budget=budget)
        examples = data["train"]
    if options["tokenBudget"]:
        # Several short examples in one forward pass, up to the budget of padded tokens (no more than
        # one example of the longest allowed length): a 4-bit model unpacks every layer's weights on
        # each pass, which one short example at a time pays again and again.
        rows = pack_rows(
            list(examples["length"]),
            options["tokenBudget"],
            per_step,
            seed=7,
            answers=list(examples["answer"]) if options.get("logitCost") else None,
            logit_cost=float(options.get("logitCost") or 0.0),
        )
        data["train"] = Dataset.from_dict({"rows": rows})
        batch = 1
        # About as many examples a step as before (per_step), so the rate and the steps keep their meaning.
        accumulate = max(1, round(per_step * len(rows) / max(1, len(examples))))
        say("BATCHES", rows=len(rows), examples=len(examples), accumulate=accumulate)
    steps_per_epoch = max(1, math.ceil(len(data["train"]) / (batch * accumulate)))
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

    # Expert practice (QLoRA, Biderman et al. 2024 "LoRA Learns Less and Forgets Less", Unsloth's
    # guide): watch the validation loss during the run, not only at its end, and keep the best
    # checkpoint, so an overfitted end (more epochs, a small set) does not become the adapter.
    evaluate = "validation" in data
    save_steps, eval_steps = checkpoint_steps(total, evaluate)
    trainer = AnswerLossTrainer(
        model=model,
        args=TrainingArguments(
            output_dir=checkpoints,
            per_device_train_batch_size=batch,
            gradient_accumulation_steps=accumulate,
            # One example at a time: 8 (the default) of the long routing prompts would need GBs of logits.
            per_device_eval_batch_size=1,
            # The packed rows ("rows") are not arguments of the model's forward.
            remove_unused_columns=False,
            # 8-bit AdamW of bitsandbytes for the LoRA weights' optimizer state (a quarter of 32-bit).
            optim=options["optim"],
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
    type(trainer).oom_limit = max(20, int(len(data["train"]) * args.epochs * OOM_SKIP_SHARE))
    last = last_checkpoint(checkpoints) if args.resume else None
    if last:
        say("RESUME", stage="TRAINING", checkpoint=os.path.basename(last))
    # The step of the checkpoint until the first new one is logged (it read "step 0" after a resume).
    say("STEP", step=int(os.path.basename(last).split("-")[1]) if last else 0, total=total)
    trainer.train(resume_from_checkpoint=last)
    model.save_pretrained(adapter_dir)
    mark(adapter_dir)
    del trainer, model
    if cuda:
        torch.cuda.empty_cache()
    merge_stage(args, torch, cuda, tokenizer, adapter_dir, merged_dir, mark)
    return convert_stage(args, merged_dir, f16, final, mark)


def run_options(args, bnb, checkpoints):
    """
    The options of this run: those it was started with when it resumes from a checkpoint (the legacy
    ones for a run started before they existed), else the current ones, written to the run folder.
    """
    path = os.path.join(args.out, OPTIONS_FILE)
    if args.resume and last_checkpoint(checkpoints):
        try:
            with open(path, encoding="utf-8") as handle:
                return {**LEGACY_OPTIONS, **json.load(handle)}
        except (OSError, ValueError):
            return dict(LEGACY_OPTIONS)
    # "fit": the budget is measured on the card once the model is loaded (fit_token_budget).
    # Version 4: examples longer than the budget are left out (not sent to the card whole) and a row's
    # answer logits are counted exactly (pack_rows).
    options = {"version": 4, "doubleQuant": True, "optim": "adamw_bnb_8bit" if bnb else "adamw_torch", "tokenBudget": args.max_length, "fit": bnb, "fitted": False}
    save_options(args, options)
    return options


def save_options(args, options):
    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, OPTIONS_FILE), "w", encoding="utf-8") as handle:
        json.dump(options, handle)


def budget_from_probe(small, large, free, total, state, max_length, extra_per_token=0.0):
    """
    Tokens of one pass that fit in the card's free memory. small and large are (tokens, peak bytes) of
    two measured passes: memory grows about linearly with the tokens (gradient checkpointing keeps one
    layer's activations, and each layer's input), so the slope is the cost of a token and the rest is
    fixed (the LoRA gradients, the dequantized layer). state: the optimizer's moments, made at the first
    step. extra_per_token: what the probe does not see, the logits of the answers of several examples
    in one pass. Rounded down to 64; at least 256 tokens, at most four of the longest examples.
    """
    per_token = max(1.0, (large[1] - small[1]) / max(1, large[0] - small[0])) + extra_per_token
    fixed = max(0.0, small[1] - per_token * small[0])
    room = free - max(FIT_RESERVE_BYTES, total * FIT_RESERVE_SHARE) - state - fixed
    budget = int(room / per_token) // 64 * 64
    return max(256, min(4 * max_length, budget)), per_token


def fit_token_budget(torch, model, max_length, optim, lengths, answer_share, exact_logits=False):
    """
    The token budget of a packed pass for this card: two passes (forward and backward, as in training)
    of 512 and 1024 tokens measure what a token costs; the budget is what the free memory holds. On any
    failure the longest example's length (the 0.2.51 budget). answer_share: the answer's share of the
    tokens; each answer position of each packed example has logits over the vocabulary (bf16, their
    float copy and its gradient, ~10 bytes a value), counted twice as the positions of a row's examples
    do not line up.
    """
    try:
        device = model.get_input_embeddings().weight.device
        if device.type != "cuda":
            return max_length
        trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
        # Two moments per weight: 1 byte each in 8-bit AdamW, 4 in 32-bit.
        state = trainable * (2 if "8bit" in optim else 8)
        vocab = int(getattr(model.config, "vocab_size", 32000))
        model.train()

        def peak(tokens):
            model.zero_grad(set_to_none=True)
            torch.cuda.empty_cache()
            torch.cuda.reset_peak_memory_stats(device)
            start = torch.cuda.memory_allocated(device)
            ids = torch.randint(100, vocab - 1, (1, tokens), device=device)
            # The answer's positions: the logits of 256 of them (answer_loss_trainer).
            keep = torch.arange(tokens - 257, tokens - 1, device=device)
            try:
                logits = model(input_ids=ids, attention_mask=torch.ones_like(ids), logits_to_keep=keep).logits
            except TypeError:
                logits = model(input_ids=ids, attention_mask=torch.ones_like(ids)).logits
            logits.float().logsumexp(-1).mean().backward()
            used = torch.cuda.max_memory_allocated(device) - start
            del logits
            model.zero_grad(set_to_none=True)
            return used

        small, large = (512, peak(512)), (1024, peak(1024))
        torch.cuda.empty_cache()
        free, total = torch.cuda.mem_get_info(device)
        budget, per_token = budget_from_probe(small, large, free, total, state, max_length, 0.0 if exact_logits else answer_share * vocab * 10 * 2)
        longer = sum(1 for length in lengths if length > budget)
        say("FIT", budget=budget, free=round(free / 1024**3, 1), token=round(per_token / 1024), longer=longer)
        if exact_logits:
            # One answer position's logits in tokens of the budget (pack_rows counts them per row).
            return budget, vocab * LOGIT_BYTES_PER_VALUE / per_token, round(free / 1024**3, 1)
        return budget
    except Exception as error:
        print(f"Dopasowanie porcji do karty nie powiodło się: {type(error).__name__}: {error}", flush=True)
        say("FIT", budget=max_length, failed=1)
        return (max_length, 0.0, None) if exact_logits else max_length
    finally:
        try:
            model.zero_grad(set_to_none=True)
            torch.cuda.empty_cache()
        except Exception:
            pass


def pack_rows(lengths, budget, cap, seed, answers=None, logit_cost=0.0):
    """
    Indices of examples grouped into rows of similar length: a row's padded size (its longest example
    times its count) stays within budget, at most cap examples. With answers and logit_cost the row's
    answer logits count too: the loss keeps every position where any example of the row has an answer
    (answer_loss_trainer), for each example, so a row of n examples padded to width w whose answers
    start no earlier than s keeps n * (w - s) positions, each costing logit_cost tokens. Sorted within chunks of a shuffled
    order (as transformers' LengthGroupedSampler), so a row is not always the same lengths; the rows
    are shuffled again by the Trainer each epoch. The same seed gives the same rows (a resumed run).
    """
    import random

    rng = random.Random(seed)
    order = list(range(len(lengths)))
    rng.shuffle(order)
    rows = []
    for start in range(0, len(order), 4096):
        row, width, first = [], 0, 0

        def cost(count, wide, answer_start):
            return wide * count + (logit_cost * count * (wide - answer_start) if logit_cost else 0)

        for index in sorted(order[start:start + 4096], key=lambda item: lengths[item]):
            wider = max(width, lengths[index])
            begins = lengths[index] - (answers[index] if answers else 0)
            earliest = min(first, begins) if row else begins
            if row and (cost(len(row) + 1, wider, earliest) > budget or len(row) >= cap):
                rows.append(row)
                row, wider, earliest = [], lengths[index], begins
            row.append(index)
            width, first = wider, earliest
        if row:
            rows.append(row)
    rng.shuffle(rows)
    return rows


def answer_loss_trainer(Trainer, torch):
    """
    A Trainer whose loss projects onto the vocabulary only the positions that predict an answer token.
    The loss was on the answer alone already (labels -100 on the prompt), but the model computed
    logits for every position: a routing prompt of ~2 000 tokens with a 60-token answer made ~2 000 x
    32 000 values in full precision, with their gradient, for nothing. Same loss, far less memory.
    """
    import torch.nn.functional as F

    class AnswerLossTrainer(Trainer):
        answer_only = True
        oom_skipped = 0
        oom_split = 0
        oom_limit = None

        def training_step(self, model, inputs, *args, **kwargs):
            # A pass that runs out of card memory (a row the fit could not foresee, another program
            # taking the card) is retried in halves down to single examples, each trimmed to its own
            # length, instead of being left out: num_items_in_batch stays the whole pass's, so the
            # parts' losses add up to the pass's loss. Only an example that does not fit even alone is
            # left out (OOM_SKIPPED counts examples); too many of them stop the run as before.
            try:
                return super().training_step(model, inputs, *args, **kwargs)
            except torch.cuda.OutOfMemoryError:
                self._free(model)
            rows = AnswerLossTrainer._rows(inputs)
            if rows > 1:
                AnswerLossTrainer.oom_split += 1
                print(f"BIELIK_TRAIN:OOM_SPLIT:count={AnswerLossTrainer.oom_split};examples={rows}", flush=True)
            return self._parts(model, inputs, rows, args, kwargs)

        @staticmethod
        def _rows(inputs):
            ids = inputs.get("input_ids")
            return int(ids.shape[0]) if ids is not None and hasattr(ids, "shape") else 1

        @staticmethod
        def _free(model):
            import gc

            # The gradients of a failed whole pass may be partial: dropped with the accumulated ones
            # (no copy is kept on the usual path, which would cost every step).
            model.zero_grad(set_to_none=True)
            gc.collect()
            torch.cuda.empty_cache()

        @staticmethod
        def _keep(model):
            # The LoRA gradients accumulated so far (the parts already done), on the CPU: a part that
            # fails in its backward leaves partial gradients, which are replaced by these.
            return [(param, None if param.grad is None else param.grad.detach().to("cpu", copy=True)) for param in model.parameters() if param.requires_grad]

        @staticmethod
        def _restore(kept):
            import gc

            for param, grad in kept:
                param.grad = None if grad is None else grad.to(param.device)
            gc.collect()
            torch.cuda.empty_cache()

        @staticmethod
        def _slice(inputs, start, stop):
            part = {key: value[start:stop] if hasattr(value, "shape") and len(value.shape) else value for key, value in inputs.items()}
            mask = part.get("attention_mask")
            if mask is not None and hasattr(mask, "sum") and len(mask.shape) == 2:
                # Padding is on the right (collate): a part is cut to its longest example.
                width = max(1, int(mask.sum(dim=1).max()))
                part = {key: value[:, :width] if hasattr(value, "shape") and len(value.shape) == 2 else value for key, value in part.items()}
            return part

        def _parts(self, model, inputs, rows, args, kwargs):
            if rows <= 1:
                AnswerLossTrainer.oom_skipped += 1
                tokens = int(inputs["input_ids"].numel()) if "input_ids" in inputs and hasattr(inputs["input_ids"], "numel") else 0
                print(f"BIELIK_TRAIN:OOM_SKIPPED:count={AnswerLossTrainer.oom_skipped};tokens={tokens}", flush=True)
                if AnswerLossTrainer.oom_limit is not None and AnswerLossTrainer.oom_skipped > AnswerLossTrainer.oom_limit:
                    raise torch.cuda.OutOfMemoryError("too many examples do not fit the card even alone")
                device = inputs["input_ids"].device if "input_ids" in inputs and hasattr(inputs["input_ids"], "device") else "cpu"
                return torch.tensor(0.0, device=device)
            half = rows // 2
            total = 0
            for start, stop in ((0, half), (half, rows)):
                part = AnswerLossTrainer._slice(inputs, start, stop)
                kept = AnswerLossTrainer._keep(model)
                try:
                    loss = super().training_step(model, part, *args, **kwargs)
                except torch.cuda.OutOfMemoryError:
                    AnswerLossTrainer._restore(kept)
                    loss = self._parts(model, part, stop - start, args, kwargs)
                total = total + (loss.detach() if hasattr(loss, "detach") else loss)
            return total

        @staticmethod
        def _chunked_loss(model, inputs, keep, targets, num_items_in_batch):
            """The answer loss from the decoder's last hidden states, the vocabulary head applied to
            LOGIT_CHUNK positions at a time under checkpoint; None when the model has no such parts
            (the caller then computes it whole)."""
            from torch.utils.checkpoint import checkpoint

            inner = getattr(model, "module", model)
            base = inner.get_base_model() if hasattr(inner, "get_base_model") else inner
            try:
                decoder = base.get_decoder()
                head = base.get_output_embeddings()
            except (AttributeError, NotImplementedError):
                return None
            if decoder is None or head is None:
                return None
            hidden = decoder(input_ids=inputs["input_ids"], attention_mask=inputs["attention_mask"]).last_hidden_state

            def part_loss(states, wanted):
                logits = head(states)
                return F.cross_entropy(logits.float().reshape(-1, logits.shape[-1]), wanted.reshape(-1), ignore_index=-100, reduction="sum")

            total = None
            for start in range(0, keep.numel(), LOGIT_CHUNK):
                positions = keep[start:start + LOGIT_CHUNK]
                loss = checkpoint(part_loss, hidden[:, positions], targets[:, positions], use_reentrant=False)
                total = loss if total is None else total + loss
            count = num_items_in_batch if num_items_in_batch is not None else (targets[:, keep] != -100).sum()
            return total / count

        def compute_loss(self, model, inputs, return_outputs=False, num_items_in_batch=None):
            if not self.answer_only or "labels" not in inputs:
                return super().compute_loss(model, inputs, return_outputs, num_items_in_batch)
            labels = inputs["labels"]
            # Logits at position p predict the token at p + 1.
            targets = labels[:, 1:]
            keep = (targets != -100).any(dim=0).nonzero().squeeze(-1)
            if keep.numel() == 0:
                keep = torch.tensor([targets.shape[1] - 1], device=labels.device)
            if keep.numel() > LOGIT_CHUNK:
                # A long answer: its logits over the vocabulary (with their float copy and gradient) at
                # once did not fit the card even for a single example (OOM_SKIPPED of the 4070, user
                # 2026-12-16). Computed in parts of LOGIT_CHUNK positions, each recomputed in the
                # backward pass: the same sum, memory of one part.
                chunked = AnswerLossTrainer._chunked_loss(model, inputs, keep, targets, num_items_in_batch)
                if chunked is not None:
                    return (chunked, None) if return_outputs else chunked
            try:
                outputs = model(input_ids=inputs["input_ids"], attention_mask=inputs["attention_mask"], logits_to_keep=keep)
            except TypeError:
                # transformers without logits_to_keep: the usual loss on all positions.
                AnswerLossTrainer.answer_only = False
                return super().compute_loss(model, inputs, return_outputs, num_items_in_batch)
            logits = outputs.logits
            if logits.shape[1] != keep.numel():
                AnswerLossTrainer.answer_only = False
                return super().compute_loss(model, inputs, return_outputs, num_items_in_batch)
            wanted = targets[:, keep]
            loss = F.cross_entropy(logits.float().reshape(-1, logits.shape[-1]), wanted.reshape(-1), ignore_index=-100, reduction="sum")
            count = num_items_in_batch if num_items_in_batch is not None else (wanted != -100).sum()
            loss = loss / count
            return (loss, outputs) if return_outputs else loss

        def prediction_step(self, model, inputs, prediction_loss_only, ignore_keys=None):
            # The evaluation needs the loss alone. transformers' own step reads outputs[1:], which a loss
            # computed in chunks does not have: every run with a validation answer over LOGIT_CHUNK
            # tokens stopped at its first evaluation, 20% of the steps (user 2026-12-23: "'NoneType'
            # object is not subscriptable" at step 2824 of 14122).
            inputs = self._prepare_inputs(inputs)
            for attempt in range(2):
                try:
                    with torch.no_grad(), self.compute_loss_context_manager():
                        loss = self.compute_loss(model, inputs)
                    return loss.detach().mean(), None, None
                except torch.cuda.OutOfMemoryError:
                    pass
                torch.cuda.empty_cache()
            # Another program took the card: this validation example is left out, the run goes on.
            print("BIELIK_TRAIN:EVAL_SKIPPED", flush=True)
            return None, None, None

    return AnswerLossTrainer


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
        import traceback

        # Where it failed (file names only, no folders of the user's computer), then what failed.
        frames = traceback.extract_tb(error.__traceback__)[-4:]
        print("Miejsce błędu: " + " > ".join(f"{os.path.basename(frame.filename)}:{frame.lineno} {frame.name}" for frame in frames), file=sys.stderr, flush=True)
        print(f"{type(error).__name__}: {error}", file=sys.stderr, flush=True)
        # The card's memory named apart: the panel says what to do (the run resumes where it stopped).
        say("ERROR", code="TRAIN_GPU_MEMORY" if type(error).__name__ == "OutOfMemoryError" else "TRAIN_FAILED")
        sys.exit(2)
