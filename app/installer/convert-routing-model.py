"""Converts the routing model to what the app downloads (app/lex-runtime/src/routing-model.ts):
sdadas/mmlw-roberta-base (Apache-2.0) at a pinned revision, exported to ONNX (last_hidden_state,
opset 17) and quantized to int8 per channel (onnxruntime). The app takes the CLS token, L2-normalised,
with the query prefix "zapytanie: " (storage/embed_worker.py --pooling cls).
Measured 2026-12-13 (routing by meaning, full pipeline, top-1): routing-10000 93.2% -> 94.2%,
DR pack test 78.4% -> 80.9%, holdout 95% -> 97%, against multilingual-e5-small.

usage: convert-routing-model.py <out dir>
"""
import hashlib
import shutil
import sys
from pathlib import Path

REPO = "sdadas/mmlw-roberta-base"
REVISION = "bdeb29a43c3d58af1e6ed9d1836703a1ddfbe1d7"

NOTICE = f"""mmlw-roberta-base ({REPO}, revision {REVISION})
Copyright Slawomir Dadas. Licensed under the Apache License, Version 2.0:
https://www.apache.org/licenses/LICENSE-2.0

Modified for Lex Machina: exported to ONNX (opset 17, last_hidden_state output) and quantized to
int8 (onnxruntime dynamic quantization, per channel). Use: CLS token, L2-normalised, query prefix "zapytanie: ".
"""


def main(out):
    import torch
    from huggingface_hub import snapshot_download
    from onnxruntime.quantization import QuantType, quantize_dynamic
    from transformers import AutoModel

    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    source = snapshot_download(REPO, revision=REVISION, allow_patterns=["config.json", "model.safetensors", "tokenizer.json"])
    model = AutoModel.from_pretrained(source).eval()

    class LastHidden(torch.nn.Module):
        def __init__(self, inner):
            super().__init__()
            self.inner = inner

        def forward(self, input_ids, attention_mask):
            return self.inner(input_ids=input_ids, attention_mask=attention_mask).last_hidden_state

    ids = torch.tensor([[0, 100, 200, 2]])
    fp32 = out / "model-fp32.onnx"
    torch.onnx.export(
        LastHidden(model), (ids, torch.ones_like(ids)), str(fp32),
        input_names=["input_ids", "attention_mask"], output_names=["last_hidden_state"],
        dynamic_axes={"input_ids": {0: "b", 1: "s"}, "attention_mask": {0: "b", 1: "s"}, "last_hidden_state": {0: "b", 1: "s"}},
        opset_version=17, dynamo=False,
    )
    quantize_dynamic(str(fp32), str(out / "model.onnx"), weight_type=QuantType.QInt8, per_channel=True)
    fp32.unlink()
    shutil.copy(Path(source) / "tokenizer.json", out / "tokenizer.json")
    (out / "NOTICE.txt").write_text(NOTICE, encoding="utf-8")
    sums = []
    for name in ["model.onnx", "tokenizer.json", "NOTICE.txt"]:
        data = (out / name).read_bytes()
        sums.append(f"{hashlib.sha256(data).hexdigest()}  {name}")
        print(name, len(data), hashlib.sha256(data).hexdigest())
    (out / "SHA256SUMS").write_text("\n".join(sums) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1])
