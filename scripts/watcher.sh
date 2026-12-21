#!/usr/bin/env bash
# Start the real-time watcher (runs until stopped). Signs guard.sync with the
# 'watcher' key from the rwaguard Stellar config; the secret never touches disk here.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
[ -d watcher/node_modules ] || (cd watcher && npm install --silent)
# Use the project's 'watcher' key if this machine has it; otherwise the watcher makes its own.
if SECRET=$(stellar keys show watcher 2>/dev/null); then WATCHER_SECRET=$SECRET exec node watcher/watcher.mjs; fi
exec node watcher/watcher.mjs
