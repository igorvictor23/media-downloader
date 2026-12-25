#!/usr/bin/env bash
set -euo pipefail

HOST_NAME="com.downframe.downloader"
ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
HOST_PATH="$ROOT_DIR/host/launchers/host-linux.sh"
TARGET_PATH="${XDG_CONFIG_HOME:-$HOME/.config}/google-chrome/NativeMessagingHosts/$HOST_NAME.json"

if [[ ! -e "$TARGET_PATH" ]]; then
  printf 'O host DownFrame ja esta desregistrado.\n'
  exit 0
fi

if [[ ! -f "$TARGET_PATH" ]] ||
  ! grep -Fq "\"name\": \"$HOST_NAME\"" "$TARGET_PATH" ||
  ! grep -Fq "\"path\": \"$HOST_PATH\"" "$TARGET_PATH"; then
  printf 'O manifesto existente nao corresponde ao host DownFrame; nenhum arquivo foi removido: %s\n' "$TARGET_PATH" >&2
  exit 1
fi

rm -- "$TARGET_PATH"
printf 'Host desregistrado. Manifesto removido: %s\n' "$TARGET_PATH"
