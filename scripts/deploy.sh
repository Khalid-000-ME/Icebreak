#!/usr/bin/env bash
# Deploy RWA Guard on Stellar testnet, end to end:
#   1. DELI26: a classic Stellar asset with AUTH_REQUIRED, AUTH_REVOCABLE and
#      CLAWBACK_ENABLED, used through its Stellar Asset Contract.
#   2. A Blend v2 protocol instance built from Blend's own audited wasm, as
#      installed on testnet (hashes in wasm/SHA256SUMS): emitter, backstop,
#      pool factory and a comet BLND:USDC backstop LP.
#   3. nav_oracle: the issuer's NAV for DELI26 and Reflector's live USDC price.
#   4. A Blend pool (USDC + DELI26 at the issuer's 50% collateral factor) with
#      the guard as its admin.
#   5. A lender, the Corner Deli as borrower, and a liquidator, using Blend's
#      testnet USDC from Blend's faucet.
# Writes every contract ID to deployments/testnet.json.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
N="--network testnet"
log() { printf '\n== %s\n' "$*" >&2; }
inv() { local id=$1 src=$2; shift 2; stellar contract invoke --id "$id" --source "$src" $N -- "$@"; }
addr() { stellar keys address "$1"; }
faucet() { # Blend testnet faucet: adds trustlines and sends 1,000 USDC + 5,000 BLND, once per account
  curl -s -m 60 "$BLEND_FAUCET/getAssets?userId=$(addr "$1")" \
    | stellar tx sign --sign-with-key "$1" $N | stellar tx send $N >/dev/null
}

START_LEDGER=$(curl -s -m 30 -X POST https://soroban-testnet.stellar.org -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | grep -o '"sequence":[0-9]*' | cut -d: -f2)
log "Accounts"
for k in operator issuer blnd-issuer deli lender liquidator; do
  stellar keys address "$k" >/dev/null 2>&1 || stellar keys generate "$k" $N --fund
done
OP=$(addr operator); ISSUER=$(addr issuer)

log "DELI26: issuer flags, then the Stellar Asset Contract"
stellar tx new set-options --source-account issuer --set-required --set-revocable --set-clawback-enabled $N >/dev/null
RWA=$(stellar contract asset deploy --asset "$ASSET_CODE:$ISSUER" --source operator $N 2>/dev/null \
  || stellar contract id asset --asset "$ASSET_CODE:$ISSUER" $N)

log "Testnet USDC from Blend's faucet"
for k in operator lender liquidator; do faucet "$k" || echo "faucet: $k already funded" >&2; done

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

log "Contracts: nav_oracle and guard"
stellar contract build >/dev/null
W=target/wasm32v1-none/release
ORACLE=$(stellar contract deploy --wasm $W/nav_oracle.wasm --source operator $N -- --admin "$OP" --publisher "$ISSUER")
inv "$ORACLE" operator set_source --asset "$USDC" --source "{\"Reflector\":[\"$REFLECTOR\",\"USDC\"]}" >/dev/null
inv "$ORACLE" operator set_source --asset "$RWA" --source '"Nav"' >/dev/null
inv "$ORACLE" issuer publish_nav --asset "$RWA" --nav "$NAV" >/dev/null
inv "$ORACLE" issuer set_terms --asset "$RWA" --terms "{\"name\":\"$ASSET_NAME\",\"coupon_bps\":$COUPON_BPS,\"maturity\":$MATURITY,\"supply\":\"$((SUPPLY * 10000000))\",\"max_ltv_bps\":$MAX_LTV_BPS}" >/dev/null

log "Blend pool"
POOL=$(inv "$FACTORY_ID" operator deploy --admin "$OP" --name "$ASSET_CODE" --salt "$(openssl rand -hex 32)" \
  --oracle "$ORACLE" --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0 | tr -d '"')
reserve() { # asset index c_factor l_factor
  inv "$POOL" operator queue_set_reserve --asset "$1" --metadata "{\"index\":$2,\"decimals\":7,\"c_factor\":$3,\"l_factor\":$4,\"util\":8000000,\"max_util\":9500000,\"r_base\":100000,\"r_one\":500000,\"r_two\":5000000,\"r_three\":15000000,\"reactivity\":20,\"supply_cap\":\"170141183460469231731687303715884105727\",\"enabled\":true}" >/dev/null
  inv "$POOL" operator set_reserve --asset "$1" >/dev/null
}
reserve "$USDC" 0 9500000 9500000
reserve "$RWA" 1 $((MAX_LTV_BPS * 1000)) $((MAX_LTV_BPS * 1000))
inv "$RWA" issuer set_authorized --id "$POOL" --authorize true >/dev/null

log "Fund the backstop and open the pool"
SHARES=$(inv "$LP" operator balance --id "$OP" | tr -d '"')
inv "$BACKSTOP_ID" operator deposit --from "$OP" --pool_address "$POOL" --amount "$SHARES" >/dev/null
inv "$POOL" operator set_status --pool_status 0 >/dev/null

log "Guard becomes pool admin"
GUARD=$(stellar contract deploy --wasm $W/guard.wasm --source operator $N -- --admin "$OP" \
  --config "{\"pool\":\"$POOL\",\"rwa\":\"$RWA\",\"debt_asset\":\"$USDC\",\"oracle\":\"$ORACLE\",\"max_nav_age\":$MAX_NAV_AGE,\"shortfall_tolerance\":\"10\"}")
inv "$POOL" operator propose_admin --new_admin "$GUARD" >/dev/null
inv "$GUARD" operator accept_pool_admin >/dev/null
inv "$GUARD" operator set_liquidity_score --score "$LIQUIDITY_SCORE" >/dev/null

log "Issue DELI26 to the Corner Deli; lender supplies USDC"
for k in deli liquidator; do
  stellar tx new change-trust --source-account "$k" --line "$ASSET_CODE:$ISSUER" $N >/dev/null || true
  inv "$RWA" issuer set_authorized --id "$(addr "$k")" --authorize true >/dev/null
done
stellar tx new change-trust --source-account deli --line "USDC:$USDC_ISSUER" $N >/dev/null || true
inv "$RWA" issuer mint --to "$(addr deli)" --amount $((SUPPLY * 10000000)) >/dev/null
inv "$POOL" lender submit --from "$(addr lender)" --spender "$(addr lender)" --to "$(addr lender)" \
  --requests "[{\"request_type\":0,\"address\":\"$USDC\",\"amount\":\"$((LENDER_USDC * 10000000))\"}]" >/dev/null

mkdir -p deployments
cat > deployments/testnet.json <<EOF
{
  "network": "testnet",
  "start_ledger": ${START_LEDGER:-1},
  "guard": "$GUARD",
  "pool": "$POOL",
  "nav_oracle": "$ORACLE",
  "rwa": "$RWA",
  "rwa_asset": "$ASSET_CODE:$ISSUER",
  "usdc": "$USDC",
  "reflector": "$REFLECTOR",
  "blend_backstop": "$BACKSTOP_ID",
  "blend_pool_factory": "$FACTORY_ID",
  "blend_emitter": "$EMITTER",
  "blnd": "$BLND",
  "backstop_lp": "$LP",
  "operator": "$OP",
  "issuer": "$ISSUER",
  "deli": "$(addr deli)",
  "lender": "$(addr lender)",
  "liquidator": "$(addr liquidator)"
}
EOF
log "Keeper first run"
bash scripts/keeper.sh
cat deployments/testnet.json
