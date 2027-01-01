#!/bin/bash
# Builds the Linux (x86-64) installer: a .deb with the desktop app in /usr/bin and the thin runtime
# payload in /usr/lib/Lex Machina/runtime. The app's preparation window runs
# linux-online-bootstrap.sh as the user at the first start (as on macOS).
# Usage: build-linux-deb.sh <output.deb>
set -euo pipefail

OUTPUT="${1:?usage: build-linux-deb.sh <output.deb>}"
INSTALLER="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$INSTALLER/../.." && pwd)"
DESKTOP="$REPO/app/lex-desktop"
TAURI="$DESKTOP/src-tauri"
PAYLOAD="$TAURI/runtime"

[ "$(uname -s)" = "Linux" ] && [ "$(uname -m)" = "x86_64" ] || { echo "Linux installer must be built on Linux x86-64" >&2; exit 1; }

# One version for the app and the manifests.
version_of() { node -p "JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'))[process.argv[2]]" "$1" "$2"; }
VERSION="$(version_of "$TAURI/tauri.conf.json" version)"
manifest_version="$(version_of "$INSTALLER/linux-release-source.json" applicationVersion)"
release_version="$(version_of "$INSTALLER/windows-release-source.json" applicationVersion)"
[ -n "$VERSION" ] && [ "$manifest_version" = "$VERSION" ] && [ "$release_version" = "$VERSION" ] || {
  echo "VERSION_MISMATCH: tauri.conf.json=$VERSION linux-release-source.json=$manifest_version windows-release-source.json=$release_version" >&2
  exit 1
}

echo "[1/5] Runtime JS"
(cd "$REPO/app/lex-runtime" && npm install --no-audit --no-fund && npm run build)
rm -rf "$PAYLOAD" && mkdir -p "$PAYLOAD/app"
cp -R "$REPO/app/lex-runtime/dist" "$PAYLOAD/app/dist"
cp "$REPO/app/lex-runtime/package.json" "$PAYLOAD/app/"
# Strona aplikacji w przeglądarce (http://127.0.0.1:4317): ten sam interfejs co okno desktop.
(cd "$REPO/app/lex-web" && npm install --no-audit --no-fund && npm run build)
cp -R "$REPO/app/lex-web/dist" "$PAYLOAD/app/web"
# The publisher's Google OAuth client ("Zaloguj kontem Google" for every user, nothing to set up).
if [ -n "${LEX_GOOGLE_OAUTH_CLIENT_JSON:-}" ]; then
  mkdir -p "$PAYLOAD/app/config" && printf '%s' "$LEX_GOOGLE_OAUTH_CLIENT_JSON" >"$PAYLOAD/app/config/google-oauth-client.json"
elif [ -f "$REPO/app/lex-runtime/config/google-oauth-client.json" ]; then
  mkdir -p "$PAYLOAD/app/config" && cp "$REPO/app/lex-runtime/config/google-oauth-client.json" "$PAYLOAD/app/config/"
else
  echo "WARNING: no Google OAuth client (LEX_GOOGLE_OAUTH_CLIENT_JSON): Google sign-in stays off in this build." >&2
fi
(cd "$PAYLOAD/app" && npm install --omit=dev --ignore-scripts --no-audit --no-fund \
  && npm ls --omit=dev --all --json >"$PAYLOAD/npm-dependency-tree.json")

echo "[2/5] Workers, corpus, manifest and bootstrap"
cp -R "$REPO/app/ocr" "$PAYLOAD/ocr"
cp -R "$REPO/app/privacy" "$PAYLOAD/privacy"
cp -R "$REPO/app/storage" "$PAYLOAD/storage"
cp -R "$REPO/Wersja rozwojowa rozpakowana" "$PAYLOAD/corpus"
# The ELI copy of the acts the act maps name (built once by the release workflow).
if [ -f "$REPO/core-law-seed/index.json" ]; then
  cp -R "$REPO/core-law-seed" "$PAYLOAD/core-law-seed"
  echo "core-law-seed: $(ls "$REPO/core-law-seed" | wc -l) files"
else
  echo "core-law-seed: none (the application downloads the acts at first start)"
fi
find "$PAYLOAD" -name "__pycache__" -type d -prune -exec rm -rf {} +
# MCP connector package must match the skill's CHECKSUMS.sha256 byte for byte.
expected="$(awk '$2=="./mcp-servers/dist/lex-mcp.mjs"{print $1}' "$PAYLOAD/corpus/prawo-polskie-v2/CHECKSUMS.sha256")"
actual="$(sha256sum "$PAYLOAD/corpus/prawo-polskie-v2/mcp-servers/dist/lex-mcp.mjs" | cut -d' ' -f1)"
[ -n "$expected" ] && [ "$expected" = "$actual" ] || { echo "MCP_BUNDLE_CHECKSUM_MISMATCH: $actual != $expected" >&2; exit 1; }
cp "$REPO/LICENSE" "$PAYLOAD/LICENSE.txt"
cp "$REPO/THIRD-PARTY-NOTICES.txt" "$PAYLOAD/THIRD-PARTY-NOTICES.txt"
cp -R "$REPO/LICENSES" "$PAYLOAD/LICENSES"
cp "$REPO/POLITYKA-PRYWATNOSCI.md" "$PAYLOAD/POLITYKA-PRYWATNOSCI.md"
cp "$INSTALLER/linux-release-source.json" "$PAYLOAD/release-source.json"
cp "$INSTALLER/linux-release-requirements.txt" "$PAYLOAD/release-requirements.txt"
mkdir -p "$PAYLOAD/bootstrap"
for file in linux-online-bootstrap.sh macos-component-state.py macos-model-state.py generate-component-lock.py prefetch-release-models.py verify-python-package-set.py; do
  cp "$INSTALLER/$file" "$PAYLOAD/bootstrap/$file"
done
chmod +x "$PAYLOAD/bootstrap/linux-online-bootstrap.sh"

echo "[3/5] Native runtime sidecar"
(cd "$DESKTOP" && cargo build --release --bin lex-runtime-sidecar --manifest-path src-tauri/Cargo.toml)
cp "$TAURI/target/release/lex-runtime-sidecar" "$PAYLOAD/lex-runtime-sidecar"
chmod +x "$PAYLOAD/lex-runtime-sidecar"

echo "[4/5] Desktop app and .deb"
# Everyone on the computer reads the code; only the package manager writes it.
chmod -R u+rwX,go+rX "$PAYLOAD"
rm -rf "$TAURI/target/release/bundle/deb"
(cd "$DESKTOP" && npm install --no-audit --no-fund && npx tauri build --bundles deb)
built="$(find "$TAURI/target/release/bundle/deb" -maxdepth 1 -type f -name '*.deb')"
[ -f "$built" ] || { echo "DEB_MISSING" >&2; exit 1; }

echo "[5/5] Package contents"
[ "$(dpkg-deb --field "$built" Version)" = "$VERSION" ] || { echo "DEB_VERSION_MISMATCH" >&2; exit 1; }
[ "$(dpkg-deb --field "$built" Architecture)" = amd64 ] || { echo "DEB_ARCHITECTURE_INVALID" >&2; exit 1; }
listing="$(mktemp)"
dpkg-deb --contents "$built" >"$listing"
for required in app/dist/http/server.js app/web/index.html lex-runtime-sidecar release-source.json release-requirements.txt \
  bootstrap/linux-online-bootstrap.sh bootstrap/generate-component-lock.py corpus/prawny-router-v3/SKILL.md; do
  grep -q " usr/lib/Lex Machina/runtime/$required$" "$listing" || { echo "PAYLOAD_REQUIRED_FILE_MISSING:$required" >&2; exit 1; }
done
for executable in "usr/bin/lex-machina" "usr/lib/Lex Machina/runtime/lex-runtime-sidecar"; do
  grep -q "^-rwxr-xr-x .*$executable$" "$listing" || { echo "NOT_EXECUTABLE:$executable" >&2; exit 1; }
done
rm -f "$listing"
cp "$built" "$OUTPUT"
echo "Installer: $OUTPUT"
