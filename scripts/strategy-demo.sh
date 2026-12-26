#!/bin/sh
# Launch a local strategy demo only when explicitly invoked.
set -eu
cd "$(dirname "$0")/.."
if [ ! -x node_modules/.bin/next ]; then
  echo "Install dependencies with npm ci first." >&2
  exit 1
fi
for port in 3401 3422; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "Port $port is in use. Close the earlier demo before starting this one." >&2
    exit 1
  fi
done
model_pid=
app_pid=
stop_children() {
  trap - EXIT INT TERM
  if [ -n "$app_pid" ]; then kill "$app_pid" 2>/dev/null || true; fi
  if [ -n "$model_pid" ]; then kill "$model_pid" 2>/dev/null || true; fi
  wait
}
trap stop_children EXIT
trap 'exit 130' INT TERM
sh scripts/local-ai.sh strategy &
model_pid=$!
until curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:3422/health >/dev/null; do
  if ! kill -0 "$model_pid" 2>/dev/null; then
    echo "The local strategy model could not start." >&2
    exit 1
  fi
  sleep 1
done
export DANEON_STRATEGY_ENDPOINT=http://127.0.0.1:3422/v1/chat/completions
export DANEON_STRATEGY_MODEL=daneon-strategy
export DANEON_STRATEGY_KEY=
export NEXT_TELEMETRY_DISABLED=1
npm run build
node_modules/.bin/next start --hostname 127.0.0.1 --port 3401 &
app_pid=$!
wait "$app_pid"
