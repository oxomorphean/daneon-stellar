#!/bin/sh
# Optional Apple Silicon demo. Nothing here is executed by install, build or the test suite.
set -eu
umask 077
if [ "$(uname -s)" != Darwin ] || [ "$(uname -m)" != arm64 ]; then
  echo "This helper is for Apple Silicon. See the README for other OpenAI-compatible servers." >&2
  exit 1
fi

cd "$(dirname "$0")/.."
mkdir -p .artifacts/local-ai
cd .artifacts/local-ai

verified_file() {
  file="$1"
  digest="$2"
  url="$3"
  if [ ! -f "$file" ]; then
    echo "Downloading $file (resumable)…"
    curl -fLsS --proto '=https' --continue-at - --retry 2 --connect-timeout 30 \
      --speed-time 90 --speed-limit 1024 "$url" -o "$file.part"
    printf '%s  %s\n' "$digest" "$file.part" | shasum -a 256 -c -
    mv "$file.part" "$file"
  else
    printf '%s  %s\n' "$digest" "$file" | shasum -a 256 -c -
  fi
}

verified_file llama.tar.gz 39eb218b6bc096a6697427407d19c45969eb9e2f7eb4e1d1bb767f7807746c0a \
  https://github.com/ggml-org/llama.cpp/releases/download/b13638/llama-b13638-bin-macos-arm64.tar.gz
if [ "${1:-}" = "strategy" ]; then
  verified_file strategy.gguf 7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5 \
    https://huggingface.co/Qwen/Qwen3-4B-GGUF/resolve/bc640142c66e1fdd12af0bd68f40445458f3869b/Qwen3-4B-Q4_K_M.gguf
  mkdir -p graph
  tar -xzf llama.tar.gz -C graph
  echo "Serving the strategy model on 127.0.0.1:3422. Stop with Ctrl+C."
  exec ./graph/llama-b13638/llama-server --offline --no-ui --no-cache-prompt --host 127.0.0.1 --port 3422 \
    -m ./strategy.gguf -c 6144 -np 1 -t 4 -a daneon-strategy --reasoning off --log-verbosity 1
fi

verified_file qwen.gguf 74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db \
  https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf

tar -xzf llama.tar.gz
echo "Serving the optional model on 127.0.0.1:3421. Stop with Ctrl+C."
exec ./llama-b13638/llama-server --offline --no-ui --no-cache-prompt --host 127.0.0.1 --port 3421 \
  -m ./qwen.gguf -c 2048 -np 1 -t 3 -a daneon-test --log-verbosity 1
