"""Fills in what Bielik training needs (developer mode), one step per call.

  packages --cuda          torch (CUDA build when an NVIDIA card is present) and the training packages
  model DIR REPO           the Hugging Face weights of Bielik (gated: the token of `huggingface-cli login`
                           or HF_TOKEN; the user accepts the model's terms on its page first)
  llama DIR SRC_URL BIN_URL BIN_SHA256
                           llama.cpp sources (convert_hf_to_gguf.py) and its binaries (llama-quantize),
                           the binaries verified by SHA-256

Progress lines: BIELIK_PREP:<step>:<text>; the last line is BIELIK_PREP:DONE or BIELIK_PREP:FAILED:<code>.
"""

import json
import hashlib
import os
import re
import shutil
import subprocess
import sys
import sysconfig
import tempfile
import urllib.request
import zipfile

TRAINING = ["transformers", "peft", "datasets", "accelerate", "huggingface_hub", "sentencepiece", "protobuf", "gguf"]
# 4-bit loading on a CUDA card (user 2026-12-07: TRAIN_FAILED "requires bitsandbytes>=0.46.1"); not needed on CPU.
TRAINING_CUDA = ["bitsandbytes>=0.46.1"]
# CUDA builds of torch, tried in order (user 2026-12-02: cu124 has no wheels for Python 3.14+ and stops at
# torch 2.6, so pip found no version). cu126 serves Python 3.12-3.15 on Windows and Linux and runs on most
# current NVIDIA drivers; cu130 is the newer line for the latest drivers (checked on the index 2026-12-02).
TORCH_CUDA_INDEXES = ["https://download.pytorch.org/whl/cu126", "https://download.pytorch.org/whl/cu130"]


def say(*parts):
    print("BIELIK_PREP:" + ":".join(str(part) for part in parts), flush=True)


# pip's answers: no build of the package for this Python, or no right to write the Python's folder.
NOT_FOUND = re.compile(r"No matching distribution found|Could not find a version that satisfies", re.I)
NO_PERMISSION = re.compile(r"WinError 5|Permission denied|Odmowa dost|Access is denied|--user", re.I)


def site_writable():
    """The Python's own package folder takes new files (C:\\Python314 installed for all users does not)."""
    if sys.prefix != getattr(sys, "base_prefix", sys.prefix):
        return True  # a virtual environment is the user's own
    folder = sysconfig.get_paths()["purelib"]
    try:
        with tempfile.NamedTemporaryFile(dir=folder):
            return True
    except OSError:
        return False


# Installed for the current user when the Python's folder is read-only (user 2026-12-05: Python 3.14 in
# C:\Python314, pip stopped on "[WinError 5] Odmowa dostępu" and the preparation said there was no torch
# for Python 3.14, although pip had found it).
USER = []


def pip(*args):
    """pip install; (exit code, its output). The output is passed on line by line to the log."""
    command = [sys.executable, "-m", "pip", "install", "--upgrade", "--disable-pip-version-check", *USER, *args]
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    tail = []
    for line in process.stdout:
        print(line.rstrip(), flush=True)
        tail = (tail + [line])[-60:]
    output = "".join(tail)
    code = process.wait()
    if code != 0 and not USER and NO_PERMISSION.search(output) and not NOT_FOUND.search(output):
        say("packages", "brak prawa zapisu w folderze Pythona; instaluję dla bieżącego użytkownika (--user)")
        USER.append("--user")
        return pip(*args)
    return code, output


def packages(cuda):
    version = f"{sys.version_info.major}.{sys.version_info.minor}"
    say("packages", f"Python {version} ({sys.executable})")
    if not site_writable():
        say("packages", "folder Pythona tylko do odczytu; pakiety instaluję dla bieżącego użytkownika (--user)")
        USER.append("--user")
    if cuda:
        missing = True
        for index in TORCH_CUDA_INDEXES:
            say("packages", f"torch ({index.rsplit('/', 1)[-1]})")
            code, output = pip("torch", "--index-url", index)
            if code == 0:
                missing = False
                break
            # Only "no build for this Python" goes on to the next index; any other failure is pip's own.
            if not NOT_FOUND.search(output):
                return "PREP_PIP_NO_PERMISSION" if NO_PERMISSION.search(output) else "PREP_PIP_FAILED"
        if missing:
            say("packages", f"brak torch z obsługą CUDA dla Pythona {version} w indeksach PyTorch")
            return "PREP_TORCH_UNAVAILABLE"
    else:
        say("packages", "torch")
        code, output = pip("torch")
        if code != 0:
            return "PREP_PIP_NO_PERMISSION" if NO_PERMISSION.search(output) else "PREP_PIP_FAILED"
    wanted = TRAINING + (TRAINING_CUDA if cuda else [])
    say("packages", " ".join(wanted))
    code, output = pip(*wanted)
    if code == 0:
        return None
    return "PREP_PIP_NO_PERMISSION" if NO_PERMISSION.search(output) else "PREP_PIP_FAILED"


def model(target, repo):
    try:
        from huggingface_hub import snapshot_download
        from huggingface_hub.utils import GatedRepoError, RepositoryNotFoundError
    except ImportError:
        return "PREP_HF_HUB_MISSING"
    say("model", repo)
    remove_partial_downloads(target, orphans_only=True)
    try:
        snapshot_download(repo_id=repo, local_dir=target, allow_patterns=["*.json", "*.safetensors", "tokenizer*", "*.model"])
    except GatedRepoError:
        return "PREP_MODEL_GATED"
    except RepositoryNotFoundError:
        return "PREP_MODEL_GATED"
    except Exception as error:  # network, disk
        say("model", f"{type(error).__name__}: {error}"[:200])
        return "PREP_MODEL_DOWNLOAD_FAILED"
    missing = missing_weights(target)
    if missing:
        say("model", "brak plików: " + ", ".join(missing[:6]))
        return "PREP_MODEL_DOWNLOAD_FAILED"
    remove_partial_downloads(target)
    return None


# huggingface_hub 1.x+ downloads each file to "<name>.<8 hex>.incomplete", unique per attempt: it
# never resumes one (an interrupted file starts from zero) and deletes it on an error, but not when the
# process is killed (the application closed, "Przerwij uzupełnianie", a restart). Those stay for good.
ORPHAN = re.compile(r"\.[0-9a-f]{8}\.incomplete$")


def remove_partial_downloads(target, orphans_only=False):
    """Parts of interrupted downloads: the orphans before a download, all of them once it is complete."""
    folder = os.path.join(target, ".cache", "huggingface", "download")
    freed = 0
    for current, _dirs, files in os.walk(folder):
        for name in files:
            if name.endswith(".incomplete") and (not orphans_only or ORPHAN.search(name)):
                path = os.path.join(current, name)
                try:
                    freed += os.path.getsize(path)
                    os.remove(path)
                except OSError:
                    pass
    if freed:
        say("model", f"usunięto pozostałości przerwanego pobierania: {freed / 1024 ** 3:.1f} GB")


def missing_weights(target):
    """The weights' files not there: config.json alone (written first) is no sign of the weights."""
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
