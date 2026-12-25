#!/usr/bin/env bash
set -euo pipefail

TMP_DIR=""
cleanup() {
  if [[ -n "$TMP_DIR" && -d "$TMP_DIR" ]]; then
    rm -rf "$TMP_DIR"
  fi
}
trap cleanup EXIT

EXTENSION_ID="${1:-${CHROME_EXTENSION_ID:-}}"

if [[ -n "$EXTENSION_ID" && ! "$EXTENSION_ID" =~ ^[a-zA-Z0-9]+$ ]]; then
  printf 'ID da extensao invalido.\n' >&2
  exit 1
fi

for cmd in curl sha256sum awk install; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    printf 'Ferramenta obrigatoria ausente no sistema: %s\n' "$cmd" >&2
    exit 1
  fi
done

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64)
    YTDLP_ASSET="yt-dlp_linux"
    NODE_ARCH="x64"
    FFMPEG_ARCH="linux64"
    ;;
  aarch64|arm64)
    YTDLP_ASSET="yt-dlp_linux_aarch64"
    NODE_ARCH="arm64"
    FFMPEG_ARCH="linuxarm64"
    ;;
  *)
    printf 'Arquitetura Linux nao suportada automaticamente: %s\n' "$ARCH" >&2
    exit 1
    ;;
esac

SOURCE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/downframe"
BIN_DIR="$INSTALL_DIR/host/bin"

required_files=(
  "host/host.js"
  "host/downloader.js"
  "host/launchers/host-linux.sh"
  "scripts/register-linux.sh"
  "scripts/unregister-linux.sh"
  "scripts/setup-linux.sh"
)
for rel_path in "${required_files[@]}"; do
  if [[ ! -f "$SOURCE_DIR/$rel_path" ]]; then
    printf 'Arquivo esperado nao encontrado: %s\n' "$SOURCE_DIR/$rel_path" >&2
    exit 1
  fi
done

download_file() {
  local url="$1"
  local dest="$2"
  curl -fSL --retry 3 --retry-delay 2 -o "$dest" "$url"
}

verify_sha256() {
  local file="$1"
  local sums_file="$2"
  local asset_name="$3"
  local expected actual

  expected="$(awk -v name="$asset_name" '
    $2 == name || $2 == "*" name || $2 == "./" name {
      print tolower($1)
      exit
    }
  ' "$sums_file")"

  if [[ -z "$expected" ]]; then
    printf 'Checksum de %s nao encontrado em %s.\n' "$asset_name" "$sums_file" >&2
    exit 1
  fi

  actual="$(sha256sum "$file" | awk '{print tolower($1)}')"
  if [[ "$actual" != "$expected" ]]; then
    printf 'Checksum SHA-256 invalido para %s.\nEsperado: %s\nRecebido: %s\n' \
      "$asset_name" "$expected" "$actual" >&2
    exit 1
  fi
}

node_is_valid() {
  local candidate="$1"
  [[ -n "$candidate" && -x "$candidate" ]] || return 1
  local version
  version="$("$candidate" --version 2>/dev/null || true)"
  [[ "$version" =~ ^v([0-9]+)\. ]] && (( BASH_REMATCH[1] >= 22 ))
}

ensure_node() {
  if node_is_valid "$BIN_DIR/node"; then
    printf '[node] Reaproveitando local: %s (%s)\n' "$BIN_DIR/node" "$("$BIN_DIR/node" --version)"
    return 0
  fi

  local system_node
  system_node="$(command -v node || true)"
  if node_is_valid "$system_node"; then
    printf '[node] Reaproveitando sistema: %s (%s)\n' "$system_node" "$("$system_node" --version)"
    return 0
  fi

  if ! command -v tar >/dev/null 2>&1; then
    printf 'tar nao encontrado para extrair o Node.js.\n' >&2
    exit 1
  fi

  printf '[node] Node.js 22+ nao encontrado; baixando versao portatil...\n'
  local base_url="https://nodejs.org/dist/latest-v22.x"
  local sums_file="$TMP_DIR/node-SHASUMS256.txt"
  download_file "$base_url/SHASUMS256.txt" "$sums_file"

  local tarball
  tarball="$(awk -v suffix="linux-${NODE_ARCH}.tar.gz" '
    $2 ~ ("^node-v22\\.[0-9]+\\.[0-9]+-" suffix "$") {
      print $2
      exit
    }
  ' "$sums_file")"

  if [[ -z "$tarball" ]]; then
    printf 'Nao foi possivel localizar o pacote Node.js 22 para %s.\n' "$NODE_ARCH" >&2
    exit 1
  fi

  local archive="$TMP_DIR/$tarball"
  local extract_dir="$TMP_DIR/node-extract"
  download_file "$base_url/$tarball" "$archive"
  verify_sha256 "$archive" "$sums_file" "$tarball"

  mkdir -p "$extract_dir"
  tar -xzf "$archive" -C "$extract_dir"

  local extracted_node
  extracted_node="$(find "$extract_dir" -type f -path '*/bin/node' | head -n 1 || true)"
  if [[ -z "$extracted_node" ]]; then
    printf 'Binario node nao encontrado apos extracao.\n' >&2
    exit 1
  fi

  chmod +x "$extracted_node"
  if ! node_is_valid "$extracted_node"; then
    printf 'O Node.js baixado nao passou na validacao de versao.\n' >&2
    exit 1
  fi

  install -m 755 "$extracted_node" "$BIN_DIR/node"
  printf '[node] Instalado em %s (%s)\n' "$BIN_DIR/node" "$("$BIN_DIR/node" --version)"
}

ensure_ffmpeg() {
  if [[ -x "$BIN_DIR/ffmpeg" ]]; then
    printf '[ffmpeg] Reaproveitando local: %s\n' "$BIN_DIR/ffmpeg"
    return 0
  fi

  local system_ffmpeg
  system_ffmpeg="$(command -v ffmpeg || true)"
  if [[ -n "$system_ffmpeg" ]]; then
    printf '[ffmpeg] Reaproveitando sistema: %s\n' "$system_ffmpeg"
    return 0
  fi

  for tool in tar xz; do
    if ! command -v "$tool" >/dev/null 2>&1; then
      printf '%s nao encontrado para extrair o FFmpeg. Instale ffmpeg pelo gerenciador da distribuicao ou instale %s.\n' "$tool" "$tool" >&2
      exit 1
    fi
  done

  printf '[ffmpeg] FFmpeg nao encontrado; baixando build estatico...\n'
  local base_url="https://github.com/BtbN/FFmpeg-Builds/releases/latest/download"
  local asset="ffmpeg-master-latest-${FFMPEG_ARCH}-gpl.tar.xz"
  local sums_file="$TMP_DIR/ffmpeg-checksums.sha256"
  local archive="$TMP_DIR/$asset"
  local extract_dir="$TMP_DIR/ffmpeg-extract"

  download_file "$base_url/checksums.sha256" "$sums_file"
  download_file "$base_url/$asset" "$archive"
  verify_sha256 "$archive" "$sums_file" "$asset"

  mkdir -p "$extract_dir"
  tar -xJf "$archive" -C "$extract_dir"

  local extracted_ffmpeg
  extracted_ffmpeg="$(find "$extract_dir" -type f -path '*/bin/ffmpeg' | head -n 1 || true)"
  if [[ -z "$extracted_ffmpeg" ]]; then
    printf 'Binario ffmpeg nao encontrado apos extracao.\n' >&2
    exit 1
  fi

  chmod +x "$extracted_ffmpeg"
  "$extracted_ffmpeg" -version >/dev/null
  install -m 755 "$extracted_ffmpeg" "$BIN_DIR/ffmpeg"
  printf '[ffmpeg] Instalado em %s\n' "$BIN_DIR/ffmpeg"
}

install_yt_dlp() {
  printf '[yt-dlp] Baixando/atualizando binario local (%s)...\n' "$YTDLP_ASSET"
  local base_url="https://github.com/yt-dlp/yt-dlp/releases/latest/download"
  local sums_file="$TMP_DIR/yt-dlp-SHA2-256SUMS"
  local temp_bin="$TMP_DIR/$YTDLP_ASSET"

  download_file "$base_url/SHA2-256SUMS" "$sums_file"
  download_file "$base_url/$YTDLP_ASSET" "$temp_bin"
  verify_sha256 "$temp_bin" "$sums_file" "$YTDLP_ASSET"

  chmod +x "$temp_bin"
  local version
  version="$("$temp_bin" --version)"
  install -m 755 "$temp_bin" "$BIN_DIR/yt-dlp"
  printf '[yt-dlp] Instalado em %s (versao %s)\n' "$BIN_DIR/yt-dlp" "$version"
}

mkdir -p "$INSTALL_DIR/host/launchers" "$INSTALL_DIR/scripts" "$BIN_DIR"
SOURCE_REAL="$(cd -- "$SOURCE_DIR" && pwd -P)"
INSTALL_REAL="$(cd -- "$INSTALL_DIR" && pwd -P)"

if [[ "$SOURCE_REAL" != "$INSTALL_REAL" ]]; then
  printf '[setup] Copiando arquivos do host para %s\n' "$INSTALL_DIR"
  cp -f "$SOURCE_DIR/host/host.js" "$INSTALL_DIR/host/host.js"
  cp -f "$SOURCE_DIR/host/downloader.js" "$INSTALL_DIR/host/downloader.js"
  cp -f "$SOURCE_DIR/host/launchers/host-linux.sh" "$INSTALL_DIR/host/launchers/host-linux.sh"
  cp -f "$SOURCE_DIR/scripts/register-linux.sh" "$INSTALL_DIR/scripts/register-linux.sh"
  cp -f "$SOURCE_DIR/scripts/unregister-linux.sh" "$INSTALL_DIR/scripts/unregister-linux.sh"
  cp -f "$SOURCE_DIR/scripts/setup-linux.sh" "$INSTALL_DIR/scripts/setup-linux.sh"
fi

chmod +x \
  "$INSTALL_DIR/host/launchers/host-linux.sh" \
  "$INSTALL_DIR/scripts/register-linux.sh" \
  "$INSTALL_DIR/scripts/unregister-linux.sh" \
  "$INSTALL_DIR/scripts/setup-linux.sh"

TMP_DIR="$(mktemp -d)"

ensure_node
ensure_ffmpeg
install_yt_dlp

printf '[setup] Registrando host nativo...\n'
if [[ -n "$EXTENSION_ID" ]]; then
  DOWNFRAME_ALLOW_RELOCATE=1 "$INSTALL_DIR/scripts/register-linux.sh" "$EXTENSION_ID"
else
  DOWNFRAME_ALLOW_RELOCATE=1 "$INSTALL_DIR/scripts/register-linux.sh"
fi
printf '[setup] Concluido em %s\n' "$INSTALL_DIR"
