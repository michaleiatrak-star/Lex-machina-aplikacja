from __future__ import annotations

import importlib.metadata
import json
from pathlib import Path
import sys


CORE_PACKAGES = ("uv", "PyMuPDF", "Pillow", "msoffcrypto-tool", "olefile")


def main() -> int:
    mode = sys.argv[2] if len(sys.argv) == 3 else None
    if len(sys.argv) not in (2, 3) or mode not in (None, "--core", "--core-requirements"):
        print("PYTHON_PACKAGE_SET_USAGE_ERROR", file=sys.stderr)
        return 2

    manifest_path = Path(sys.argv[1])
    manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    expected = manifest.get("pythonPackages")
    if not isinstance(expected, dict):
        print("PYTHON_PACKAGE_SET_MANIFEST_INVALID", file=sys.stderr)
        return 2

    if mode:
        if any(not isinstance(expected.get(name), str) for name in CORE_PACKAGES):
            print("PYTHON_PACKAGE_SET_CORE_MANIFEST_INVALID", file=sys.stderr)
            return 2
        expected = {name: expected[name] for name in CORE_PACKAGES}
        if mode == "--core-requirements":
            for name, version in expected.items():
                print(f"{name}=={version}")
            return 0

    bad: list[str] = []
    for name, wanted in expected.items():
        package_name = str(name)
        wanted_version = str(wanted)
        try:
            actual = importlib.metadata.version(package_name)
        except importlib.metadata.PackageNotFoundError:
            actual = None
        if actual != wanted_version:
            bad.append(f"{package_name}:{actual!r}!={wanted_version!r}")

    if bad:
        print(";".join(bad))
        return 1

    print("PYTHON_PACKAGE_SET_PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
