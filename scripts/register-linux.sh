#!/usr/bin/env bash
set -euo pipefail

HOST_NAME="com.seuprojeto.downloader"
EXTENSION_ID="${1:-${CHROME_EXTENSION_ID:-}}"

if [[ -z "$EXTENSION_ID" ]]; then
  printf 'Uso: %s EXTENSION_ID\n' "$0" >&2
  exit 1
fi

if [[ ! "$EXTENSION_ID" =~ ^[a-zA-Z0-9]+$ ]]; then
  printf 'ID da extensao invalido\n' >&2
  exit 1
fi

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
HOST_PATH="$ROOT_DIR/host/launchers/host-linux.sh"
TARGET_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/google-chrome/NativeMessagingHosts"
TARGET_PATH="$TARGET_DIR/$HOST_NAME.json"

mkdir -p "$TARGET_DIR"
cat > "$TARGET_PATH" <<EOF
{
  "name": "$HOST_NAME",
  "description": "Host local para downloads de video via yt-dlp",
  "path": "$HOST_PATH",
  "type": "stdio",
  "allowed_origins": [
    "chrome-extension://$EXTENSION_ID/"
  ]
}
EOF

chmod +x "$HOST_PATH"
printf 'Host registrado em %s\n' "$TARGET_PATH"
