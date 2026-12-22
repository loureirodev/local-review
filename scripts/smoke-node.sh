#!/usr/bin/env bash
# Starts the built CLI on Node and requests the UI and API routes. A Bun-only
# API fails here with a ReferenceError the first time a request reaches it.
# Usage: scripts/smoke-node.sh  (NODE=/path/to/node to pick a binary)
set -euo pipefail
NODE=${NODE:-node}
"$NODE" dist/cli/index.js --version
# Starts the CLI with the given args, waits for its URL and requests each path.
smoke() {
  local args=$1; shift
  local log; log=$(mktemp)
  "$NODE" dist/cli/index.js --no-open --port 0 $args 2>"$log" &
  local pid=$! url=""
  for _ in $(seq 50); do
    url=$(grep -o 'http://localhost:[0-9]*' "$log" || true)
    [ -n "$url" ] && break
    kill -0 $pid 2>/dev/null || break
    sleep 0.2
  done
  [ -n "$url" ] || { cat "$log"; kill $pid 2>/dev/null; return 1; }
  local status=0
  for path in "$@"; do
    curl --fail --silent --show-error "$url$path" -o /dev/null || status=1
  done
  kill $pid
  return $status
}
smoke "--folder src" / /api/session /api/folder/tree
# Pending mode: /api/diff answers 500 when running git fails.
smoke "" /api/diff
echo "smoke ok"
