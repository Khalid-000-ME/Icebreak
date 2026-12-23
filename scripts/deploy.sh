#!/usr/bin/env bash
# Deploy RWA Guard on Stellar testnet.
#   1. A Blend v2 protocol instance from Blend's own wasm as installed on
#      testnet (hashes in wasm/SHA256SUMS): emitter, backstop, pool factory and
#      a comet BLND:USDC backstop LP, with our own testnet BLND.
#   2. One guarded market per file in scripts/markets/ (DELI26, DEMO26), via
#      scripts/add_market.sh.
# Writes deployments/testnet.json (shared) and deployments/markets/<CODE>.json.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh

START_LEDGER=$(curl -s -m 30 -X POST https://soroban-testnet.stellar.org -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | grep -o '"sequence":[0-9]*' | cut -d: -f2)

log "Shared accounts"
for k in operator blnd-issuer liquidator watcher; do key "$k"; done
OP=$(addr operator)
for k in operator liquidator; do faucet "$k"; done

log "BLND for our Blend instance (classic asset + SAC)"
BLND_ISSUER=$(addr blnd-issuer)
BLND=$(stellar contract asset deploy --asset "BLND:$BLND_ISSUER" --source operator $N 2>/dev/null \
  || stellar contract id asset --asset "BLND:$BLND_ISSUER" $N)
stellar tx new change-trust --source-account operator --line "BLND:$BLND_ISSUER" $N >/dev/null || true
inv "$BLND" blnd-issuer mint --to "$OP" --amount $((BACKSTOP_BLND * 10000000)) >/dev/null

log "Comet BLND:USDC 80/20 backstop LP"
COMET_HASH=$(stellar contract upload --wasm wasm/comet.wasm --source operator $N)
LP=$(stellar contract deploy --wasm-hash "$COMET_HASH" --source operator $N)
inv "$LP" operator init --controller "$OP" --tokens "[\"$BLND\",\"$USDC\"]" --weights '["8000000","2000000"]' \
  --balances "[\"$((BACKSTOP_BLND * 10000000))\",\"$((BACKSTOP_USDC * 10000000))\"]" --swap_fee 30000 >/dev/null
LP_UNIT=$(inv "$LP" operator get_total_supply | tr -d '"')

log "Emitter, backstop and pool factory (Blend wasm by hash)"
S_BACKSTOP=$(openssl rand -hex 32); S_FACTORY=$(openssl rand -hex 32)
BACKSTOP_ID=$(stellar contract id wasm --salt "$S_BACKSTOP" --source-account operator $N)
FACTORY_ID=$(stellar contract id wasm --salt "$S_FACTORY" --source-account operator $N)
EMITTER=$(stellar contract deploy --wasm-hash "$H_EMITTER" --source operator $N)
inv "$EMITTER" operator initialize --blnd_token "$BLND" --backstop "$BACKSTOP_ID" --backstop_token "$LP" >/dev/null
stellar contract deploy --wasm-hash "$H_BACKSTOP" --salt "$S_BACKSTOP" --source operator $N -- \
  --backstop_token "$LP" --emitter "$EMITTER" --blnd_token "$BLND" --usdc_token "$USDC" \
  --pool_factory "$FACTORY_ID" --drop_list '[]' >/dev/null
stellar contract deploy --wasm-hash "$H_FACTORY" --salt "$S_FACTORY" --source operator $N -- \
  --pool_init_meta "{\"backstop\":\"$BACKSTOP_ID\",\"blnd_id\":\"$BLND\",\"pool_hash\":\"$H_POOL\"}" >/dev/null

stellar contract build >/dev/null
log "USDC price_guard (Reflector + RedStone + Chainlink, median, fails closed)"
PRICE_GUARD=$(stellar contract deploy --wasm target/wasm32v1-none/release/price_guard.wasm --source operator $N -- \
  --admin "$OP" --config "{\"symbol\":\"USDC\",\"feeds\":[{\"Reflector\":[\"$REFLECTOR\",\"USDC\"]},{\"RedStone\":[\"$REDSTONE\",\"USDC\"]},{\"Chainlink\":[\"$CHAINLINK\",\"$CHAINLINK_USDC\"]}],\"max_age\":$PG_MAX_AGE,\"min_sources\":$PG_MIN_SOURCES,\"max_deviation_bps\":$PG_MAX_DEVIATION_BPS}")

mkdir -p deployments/markets
rm -f deployments/markets/*.json
cat > deployments/testnet.json <<JSON
{
  "network": "testnet",
  "start_ledger": ${START_LEDGER:-1},
  "usdc": "$USDC",
  "reflector": "$REFLECTOR",
  "redstone": "$REDSTONE",
  "chainlink": "$CHAINLINK",
  "price_guard": "$PRICE_GUARD",
  "blend_backstop": "$BACKSTOP_ID",
  "blend_pool_factory": "$FACTORY_ID",
  "blend_emitter": "$EMITTER",
  "blnd": "$BLND",
  "backstop_lp": "$LP",
  "lp_unit": "$LP_UNIT",
  "operator": "$OP",
  "liquidator": "$(addr liquidator)",
  "watcher": "$(addr watcher)"
}
JSON

for f in scripts/markets/*.sh; do bash scripts/add_market.sh "$(basename "$f" .sh)"; done
log "Keeper first run"
bash scripts/keeper.sh
