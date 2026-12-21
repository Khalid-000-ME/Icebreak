#!/usr/bin/env bash
# Upgrade a market's guard without touching its pool, positions or backstop:
# deploy a new guard with the same config, the old guard proposes it as pool
# admin, the new guard accepts. The old ID is kept in previous_guards so the
# web app still shows its history.
#   bash scripts/replace_guard.sh <CODE>
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
M=${1:?usage: replace_guard.sh <CODE>}
source "scripts/markets/$M.sh"
F="deployments/markets/$M.json"
OLD=$(mkt "$M" guard); OP=$(shared operator)
stellar contract build >/dev/null
log "$M: deploy the new guard"
NEW=$(stellar contract deploy --wasm target/wasm32v1-none/release/guard.wasm --source operator $N -- --admin "$OP" \
  --config "{\"pool\":\"$(mkt "$M" pool)\",\"rwa\":\"$(mkt "$M" rwa)\",\"debt_asset\":\"$USDC\",\"oracle\":\"$(mkt "$M" nav_oracle)\",\"max_nav_age\":$MAX_NAV_AGE,\"shortfall_tolerance\":\"10\"}")
log "$M: hand the pool admin from $OLD to $NEW"
inv "$OLD" operator propose_pool_admin --new_admin "$NEW" >/dev/null
inv "$NEW" operator accept_pool_admin >/dev/null
inv "$NEW" operator set_liquidity_score --score "$LIQUIDITY_SCORE" >/dev/null
PREV=$(grep -o '"previous_guards": \[[^]]*\]' "$F" | sed -E 's/.*\[(.*)\]/\1/' || true)
sed -i -E "/\"previous_guards\"/d; s#\"guard\": \"$OLD\",#\"guard\": \"$NEW\",\n  \"previous_guards\": [${PREV:+$PREV, }\"$OLD\"],#" "$F"
echo "pool admin is now: $(inv "$(mkt "$M" pool)" operator get_admin)"
bash scripts/keeper.sh "$M"
