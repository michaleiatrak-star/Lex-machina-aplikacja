#!/bin/bash
set -euo pipefail
package="${1:?Provide the installer package path}"
variant="${2:-auto}"
installer="$(cd "$(dirname "$0")" && pwd)"
case "$variant" in
  auto|online|offline) ;;
  *) echo "INVALID_MACOS_INSTALLER_VARIANT" >&2; exit 1 ;;
esac
work="$(mktemp -d "${TMPDIR:-/tmp}/lex-package-check.XXXXXX")"
trap 'rm -rf "$work"' EXIT
pkgutil --expand-full "$package" "$work/expanded"
script="$work/expanded/LexMachina-component.pkg/Scripts/postinstall"
if [ ! -f "$script" ] || [ ! -x "$script" ]; then
  echo "Installer postinstall script is missing or not executable" >&2
  exit 1
fi
[ "$(head -n 1 "$script")" = '#!/bin/bash' ] || { echo 'Invalid postinstall interpreter' >&2; exit 1; }
bash -n "$script"
cmp -s "$script" "$installer/macos/scripts/postinstall" || { echo "UNEXPECTED_POSTINSTALL" >&2; exit 1; }
app="$work/expanded/LexMachina-component.pkg/Payload/Applications/Lex Machina.app"
codesign --verify --deep --strict "$app"
runtime="$app/Contents/Resources/runtime"
offline="$runtime/offline"
if [ "$variant" = auto ]; then
  variant=online
  [ ! -d "$offline" ] || variant=offline
fi
if [ "$variant" = online ]; then
  [ ! -e "$offline" ] || { echo "ONLINE_PAYLOAD_INCLUDES_OFFLINE_COMPONENTS" >&2; exit 1; }
else
  manifest="$runtime/release-source.json"
  node="$(plutil -extract runtime.node.version raw -o - "$manifest")"
  python="$(plutil -extract runtime.python.version raw -o - "$manifest")"
  for file in "downloads/node-v$node-darwin-arm64.tar.gz" \
    "downloads/cpython-$python-aarch64-apple-darwin-install_only.tar.gz"; do
    [ -s "$offline/$file" ] || { echo "OFFLINE_PAYLOAD_MISSING:$file" >&2; exit 1; }
  done
  [ -d "$offline/wheels" ] && [ -d "$offline/models/stanza/pl" ] || {
    echo "OFFLINE_PAYLOAD_INCOMPLETE" >&2; exit 1;
  }
fi
echo 'MACOS_PACKAGE_CHECK_PASS'
