"""Fills in what Bielik training needs (developer mode), one step per call.

  packages --cuda          torch (CUDA build when an NVIDIA card is present) and the training packages
  model DIR REPO           the Hugging Face weights of Bielik (gated: the token of `huggingface-cli login`
                           or HF_TOKEN; the user accepts the model's terms on its page first)
  llama DIR SRC_URL BIN_URL BIN_SHA256
                           llama.cpp sources (convert_hf_to_gguf.py) and its binaries (llama-quantize),
                           the binaries verified by SHA-256

Progress lines: BIELIK_PREP:<step>:<text>; the last line is BIELIK_PREP:DONE or BIELIK_PREP:FAILED:<code>.
"""

import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

TRAINING = ["transformers", "peft", "datasets", "accelerate", "huggingface_hub", "sentencepiece", "protobuf", "gguf"]
TORCH_CUDA_INDEX = "https://download.pytorch.org/whl/cu124"


def say(*parts):
    print("BIELIK_PREP:" + ":".join(str(part) for part in parts), flush=True)


def pip(*args):
    return subprocess.run([sys.executable, "-m", "pip", "install", "--upgrade", "--disable-pip-version-check", *args]).returncode


def packages(cuda):
    say("packages", "torch")
    if pip("torch", *(["--index-url", TORCH_CUDA_INDEX] if cuda else [])) != 0:
        return "PREP_PIP_FAILED"
    say("packages", " ".join(TRAINING))
    return None if pip(*TRAINING) == 0 else "PREP_PIP_FAILED"


def model(target, repo):
    try:
        from huggingface_hub import snapshot_download
        from huggingface_hub.utils import GatedRepoError, RepositoryNotFoundError
    except ImportError:
        return "PREP_HF_HUB_MISSING"
    say("model", repo)
    try:
        snapshot_download(repo_id=repo, local_dir=target, allow_patterns=["*.json", "*.safetensors", "tokenizer*", "*.model"])
    except GatedRepoError:
        return "PREP_MODEL_GATED"
    except RepositoryNotFoundError:
        return "PREP_MODEL_GATED"
    except Exception as error:  # network, disk
        say("model", f"{type(error).__name__}: {error}"[:200])
        return "PREP_MODEL_DOWNLOAD_FAILED"
    return None if os.path.isfile(os.path.join(target, "config.json")) else "PREP_MODEL_DOWNLOAD_FAILED"


def fetch(url, file):
    with urllib.request.urlopen(url, timeout=120) as response, open(file, "wb") as out:
        shutil.copyfileobj(response, out, 1 << 20)


def llama(target, src_url, bin_url, bin_sha):
    os.makedirs(target, exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        say("llama", "sources")
        source_zip = os.path.join(temp, "src.zip")
        fetch(src_url, source_zip)
        with zipfile.ZipFile(source_zip) as archive:
            top = archive.namelist()[0].split("/")[0]
            archive.extractall(temp)
        for name in os.listdir(os.path.join(temp, top)):
            destination = os.path.join(target, name)
            if os.path.isdir(destination):
                shutil.rmtree(destination)
            shutil.move(os.path.join(temp, top, name), destination)
        if bin_url and bin_url != "-":
            say("llama", "binaries")
            bin_zip = os.path.join(temp, "bin.zip")
            fetch(bin_url, bin_zip)
            digest = hashlib.sha256(open(bin_zip, "rb").read()).hexdigest()
            if digest != bin_sha:
                return "PREP_LLAMA_SHA256_MISMATCH"
            with zipfile.ZipFile(bin_zip) as archive:
                archive.extractall(os.path.join(target, "bin"))
    return None if os.path.isfile(os.path.join(target, "convert_hf_to_gguf.py")) else "PREP_LLAMA_FAILED"


def main():
    step = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        if step == "packages":
            failure = packages("--cuda" in sys.argv[2:])
        elif step == "model":
            failure = model(sys.argv[2], sys.argv[3])
        elif step == "llama":
            failure = llama(*sys.argv[2:6])
        else:
            failure = "PREP_STEP_UNKNOWN"
    except Exception as error:
        say(step or "?", f"{type(error).__name__}: {error}"[:200])
        failure = "PREP_FAILED"
    say("FAILED", failure) if failure else say("DONE")
    return 1 if failure else 0


if __name__ == "__main__":
    sys.exit(main())
