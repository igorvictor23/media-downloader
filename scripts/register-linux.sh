#!/usr/bin/env bash
set -euo pipefail

HOST_NAME="com.downframe.downloader"
DEFAULT_EXTENSION_ID="gbjdmjjabmbgcekaokdfokleffpnnedm"
EXTENSION_ID="${1:-${CHROME_EXTENSION_ID:-$DEFAULT_EXTENSION_ID}}"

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
BIN_DIR="$ROOT_DIR/host/bin"
NODE_PATH="$BIN_DIR/node"

if [[ ! -x "$NODE_PATH" ]]; then
  NODE_PATH="$(command -v node || true)"
fi

if [[ -z "$NODE_PATH" ]]; then
  printf 'Node.js 22+ nao encontrado. Instale-o pelo gerenciador oficial da distribuicao ou disponibilize-o em host/bin/.\n' >&2
  exit 1
fi

NODE_VERSION="$("$NODE_PATH" --version 2>/dev/null || true)"
if [[ ! "$NODE_VERSION" =~ ^v([0-9]+)\. ]] || (( BASH_REMATCH[1] < 22 )); then
  printf 'O DownFrame requer Node.js 22 ou superior; encontrado: %s\n' "${NODE_VERSION:-versao desconhecida}" >&2
  exit 1
fi

resolve_executable() {
  local name="$1"
  local local_path="$BIN_DIR/$name"

  if [[ -x "$local_path" ]]; then
    printf '%s\n' "$local_path"
    return 0
  fi

  command -v "$name" || return 1
}

if ! YT_DLP_PATH="$(resolve_executable yt-dlp)"; then
  printf 'yt-dlp nao encontrado em host/bin/ nem no PATH. Obtenha a versao oficial em https://github.com/yt-dlp/yt-dlp/releases.\n' >&2
  exit 1
fi

if ! FFMPEG_PATH="$(resolve_executable ffmpeg)"; then
  printf 'FFmpeg nao encontrado em host/bin/ nem no PATH. Consulte os downloads oficiais em https://ffmpeg.org/download.html.\n' >&2
  exit 1
fi

TARGET_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/google-chrome/NativeMessagingHosts"
TARGET_PATH="$TARGET_DIR/$HOST_NAME.json"

if [[ -e "$TARGET_PATH" ]]; then
  if [[ ! -f "$TARGET_PATH" ]] || ! grep -Fq "\"name\": \"$HOST_NAME\"" "$TARGET_PATH"; then
    printf 'O manifesto existente nao corresponde a esta instalacao do DownFrame; nenhum arquivo foi alterado: %s\n' "$TARGET_PATH" >&2
    exit 1
  fi
  if [[ "${DOWNFRAME_ALLOW_RELOCATE:-0}" != "1" ]] && ! grep -Fq "\"path\": \"$HOST_PATH\"" "$TARGET_PATH"; then
    printf 'O manifesto existente nao corresponde a esta instalacao do DownFrame; nenhum arquivo foi alterado: %s\n' "$TARGET_PATH" >&2
    exit 1
  fi
fi

mkdir -p "$TARGET_DIR"
cat > "$TARGET_PATH" <<EOF
{
  "name": "$HOST_NAME",
  "description": "Host local para downloads de midia via yt-dlp",
  "path": "$HOST_PATH",
  "type": "stdio",
  "allowed_origins": [
    "chrome-extension://$EXTENSION_ID/"
  ]
}
EOF

chmod +x "$HOST_PATH"
printf 'Host registrado em %s\nNode.js: %s (%s)\nyt-dlp: %s\nFFmpeg: %s\n' \
  "$TARGET_PATH" "$NODE_VERSION" "$NODE_PATH" "$YT_DLP_PATH" "$FFMPEG_PATH"
