"""Sentence embeddings for the local case-law search (search by meaning next to search by words).

Model: intfloat/multilingual-e5-small (MIT), ONNX int8 export (Xenova), 384 dimensions, Polish among
its languages. e5 expects the prefixes "query: " and "passage: "; the vector is the mean of the token
states under the attention mask, L2-normalised (as in the model card).

Protocol: one JSON object per line on stdin, {"kind": "query"|"passage", "texts": [...]}; one line on
stdout, {"vectors": [base64 float32 ...]} or {"error": "..."}. The model loads once.

Options after the model directory, for other models: --pooling mean|cls, --query-prefix TEXT,
--passage-prefix TEXT. Domain routing uses sdadas/mmlw-roberta-base (Apache-2.0, 768 dimensions):
--pooling cls --query-prefix "zapytanie: " --passage-prefix "" (as in its model card).
"""

import base64
import json
import os
import sys

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

MAX_TOKENS = 512


def load(model_dir):
    tokenizer = Tokenizer.from_file(os.path.join(model_dir, "tokenizer.json"))
    tokenizer.enable_truncation(MAX_TOKENS)
    tokenizer.enable_padding()
    options = ort.SessionOptions()
    options.intra_op_num_threads = max(1, min(4, (os.cpu_count() or 2) // 2))
    session = ort.InferenceSession(os.path.join(model_dir, "model.onnx"), options, providers=["CPUExecutionProvider"])
    return tokenizer, session


def clean(text):
    """A str the tokenizer accepts: lone UTF-16 surrogates (a pair cut in half upstream) and NULs
    make tokenizers reject the whole batch with "TextEncodeInput must be Union[...]"."""
    return str(text).encode("utf-8", "replace").decode("utf-8", "replace").replace("\x00", " ")


def embed(tokenizer, session, texts, kind, pooling="mean", prefixes=("query: ", "passage: ")):
    prefix = prefixes[0] if kind == "query" else prefixes[1]
    texts = [clean(t) for t in texts]
    encoded = tokenizer.encode_batch([prefix + t for t in texts])
    ids = np.array([e.ids for e in encoded], dtype=np.int64)
    mask = np.array([e.attention_mask for e in encoded], dtype=np.int64)
    feeds = {"input_ids": ids, "attention_mask": mask}
    if any(i.name == "token_type_ids" for i in session.get_inputs()):
        feeds["token_type_ids"] = np.zeros_like(ids)
    states = session.run(None, feeds)[0]
    if pooling == "cls":
        pooled = states[:, 0, :].astype(np.float32)
    else:
        weights = mask[..., None].astype(np.float32)
        pooled = (states * weights).sum(axis=1) / np.maximum(weights.sum(axis=1), 1e-9)
    pooled /= np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-12)
    return [base64.b64encode(v.astype(np.float32).tobytes()).decode("ascii") for v in pooled]


def options(args):
    found = {"--pooling": "mean", "--query-prefix": "query: ", "--passage-prefix": "passage: "}
    for name, value in zip(args[::2], args[1::2]):
        if name not in found:
            raise SystemExit(f"unknown option {name}")
        found[name] = value
    if found["--pooling"] not in ("mean", "cls"):
        raise SystemExit("--pooling must be mean or cls")
    return found["--pooling"], (found["--query-prefix"], found["--passage-prefix"])


def main():
    model_dir = sys.argv[1]
    pooling, prefixes = options(sys.argv[2:])
    tokenizer, session = load(model_dir)
    print(json.dumps({"ready": True, "dimensions": int(session.get_outputs()[0].shape[-1] or 384)}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
            texts = [str(t)[:4000] for t in request.get("texts", [])][:64]
            print(json.dumps({"vectors": embed(tokenizer, session, texts, request.get("kind", "passage"), pooling, prefixes)}), flush=True)
        except Exception as error:  # reported to the runtime, which falls back to search by words
            print(json.dumps({"error": f"{type(error).__name__}: {error}"}), flush=True)


if __name__ == "__main__":
    main()
