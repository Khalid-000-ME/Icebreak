#!/usr/bin/env bash
# Start the real-time watcher (runs until stopped). Signs guard.sync with the
# 'watcher' key from the rwaguard Stellar config; the secret never touches disk here.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
[ -d watcher/node_modules ] || (cd watcher && npm install --silent)
WATCHER_SECRET=$(stellar keys show watcher) exec node watcher/watcher.mjs
