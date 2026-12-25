#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST_SRC="$ROOT_DIR/extension/manifest.json"
POPUP_DIST="$ROOT_DIR/extension/popup/dist"

if [[ ! -f "$MANIFEST_SRC" ]]; then
  printf 'Manifest nao encontrado: %s\n' "$MANIFEST_SRC" >&2
  exit 1
fi

if [[ ! -d "$POPUP_DIST" ]]; then
  printf 'Build do popup nao encontrado em %s. Rode npm run build em frontend/ antes.\n' "$POPUP_DIST" >&2
  exit 1
fi

for cmd in node zip unzip; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    printf 'Ferramenta obrigatoria ausente: %s\n' "$cmd" >&2
    exit 1
  fi
done

VERSION="$(node -e '
  const fs = require("fs");
  const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (!m.version) process.exit(1);
  process.stdout.write(m.version);
' "$MANIFEST_SRC")"

OUT_PATH="${1:-$(dirname "$ROOT_DIR")/downframe-cws-v${VERSION}.zip}"
OUT_DIR="$(dirname "$OUT_PATH")"
mkdir -p "$OUT_DIR"
OUT_PATH="$(cd "$OUT_DIR" && pwd)/$(basename "$OUT_PATH")"

STAGING="$(mktemp -d)"
cleanup() {
  rm -rf "$STAGING"
}
trap cleanup EXIT

mkdir -p "$STAGING/popup"
cp "$ROOT_DIR/extension/background.js" "$STAGING/"
cp -R "$ROOT_DIR/extension/icons" "$STAGING/icons"
cp -R "$POPUP_DIST" "$STAGING/popup/dist"

node -e '
  const fs = require("fs");
  const [src, dst] = process.argv.slice(1);
  const manifest = JSON.parse(fs.readFileSync(src, "utf8"));
  delete manifest.key;
  fs.writeFileSync(dst, JSON.stringify(manifest, null, 2) + "\n", "utf8");
' "$MANIFEST_SRC" "$STAGING/manifest.json"

node -e '
  const fs = require("fs");
  const manifest = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (Object.prototype.hasOwnProperty.call(manifest, "key")) {
    console.error("Erro: campo key ainda presente no manifest da Chrome Web Store.");
    process.exit(1);
  }
' "$STAGING/manifest.json"

rm -f "$OUT_PATH"
(cd "$STAGING" && zip -qr "$OUT_PATH" .)
printf 'Pacote Chrome Web Store criado em %s\n' "$OUT_PATH"
