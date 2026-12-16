#!/usr/bin/env bash
# PC版の推論用。配布元とハッシュを固定し、検証済みのファイルだけを使う。
set -euo pipefail
umask 077
CHAT_HOME=$(cd "$(dirname "$0")/.." && node --input-type=module -e 'import {chatHome} from "./server/home.ts"; process.stdout.write(chatHome())')
[[ $CHAT_HOME = /* && $(uname -sm) = 'Linux x86_64' ]] || { echo 'ERROR Linux x86_64 と絶対パスが必要です' >&2; exit 1; }
mkdir -p "$CHAT_HOME"/{runtime,models}
cd "$CHAT_HOME"
exec 9>runtime/.setup.lock
flock -n 9 || { echo 'ERROR 導入処理が進行中です' >&2; exit 1; }
fetch_checked() {
  local file=$1 url=$2 digest=$3
  if [[ -f $file ]]; then
    printf '%s  %s\n' "$digest" "$file" | sha256sum --check -
    return
  fi
  echo "INFO 取得中 $file" >&2
  curl --fail --location --silent --show-error --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 900 --retry 2 --retry-delay 5 --retry-max-time 1500 \
    --output "$file.part" "$url"
  printf '%s  %s\n' "$digest" "$file.part" | sha256sum --check -
  mv "$file.part" "$file"
}
fetch_checked runtime/llama-b13171.tar.gz \
  https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-ubuntu-x64.tar.gz \
  9dfd06783e12d2d03db426fa77497f380acea847b8b3ce1c24b9d6b11b401e9b
tar -xzf runtime/llama-b13171.tar.gz --no-same-owner -C runtime --wildcards 'llama-b13171/lib*.so*' 'llama-b13171/llama-server'
runtime/llama-b13171/llama-server --version
fetch_checked models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf \
  https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf \
  3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597
echo 'INFO ローカルモデルの準備ができました'
