#!/usr/bin/env bash
# Add one guarded market to the Blend instance from deploy.sh:
#   bash scripts/add_market.sh <CODE>      (parameters in scripts/markets/<CODE>.sh)
# Creates: the regulated asset (AUTH_REQUIRED + REVOCABLE + CLAWBACK) and its
# SAC, a nav_oracle with the issuer as NAV publisher and Reflector for USDC, a
# Blend pool with a funded backstop, the guard as pool admin, a lender and a
# borrower position. Writes deployments/markets/<CODE>.json.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
CODE=${1:?usage: add_market.sh <CODE>}
source "scripts/markets/$CODE.sh"
lc=$(echo "$CODE" | tr 'A-Z' 'a-z')
ISS="$lc-issuer"; BOR="$lc-borrower"; LEN="$lc-lender"
W=target/wasm32v1-none/release
OP=$(shared operator); LP=$(shared backstop_lp); BLND=$(shared blnd)
BACKSTOP=$(shared blend_backstop); FACTORY=$(shared blend_pool_factory); LP_UNIT=$(shared lp_unit)

log "$CODE: accounts"
for k in "$ISS" "$BOR" "$LEN"; do key "$k"; done
faucet "$LEN"
ISSUER=$(addr "$ISS")

log "$CODE: issuer flags, then the Stellar Asset Contract"
stellar tx new set-options --source-account "$ISS" --set-required --set-revocable --set-clawback-enabled $N >/dev/null
RWA=$(stellar contract asset deploy --asset "$CODE:$ISSUER" --source operator $N 2>/dev/null \
  || stellar contract id asset --asset "$CODE:$ISSUER" $N)

log "$CODE: price feed (issuer NAV + USDC from price_guard)"
ORACLE=$(stellar contract deploy --wasm $W/nav_oracle.wasm --source operator $N -- --admin "$OP" --publisher "$ISSUER")
inv "$ORACLE" operator set_source --asset "$USDC" --source "{\"Reflector\":[\"$(shared price_guard)\",\"USDC\"]}" >/dev/null
inv "$ORACLE" operator set_source --asset "$RWA" --source '"Nav"' >/dev/null
inv "$ORACLE" "$ISS" publish_nav --asset "$RWA" --nav "$NAV" >/dev/null
inv "$ORACLE" "$ISS" set_terms --asset "$RWA" --terms "{\"name\":\"$ASSET_NAME\",\"coupon_bps\":$COUPON_BPS,\"maturity\":$MATURITY,\"supply\":\"$((SUPPLY * 10000000))\",\"max_ltv_bps\":$MAX_LTV_BPS}" >/dev/null

log "$CODE: Blend pool"
POOL=$(inv "$FACTORY" operator deploy --admin "$OP" --name "$CODE" --salt "$(openssl rand -hex 32)" \
  --oracle "$ORACLE" --backstop_take_rate 1000000 --max_positions 4 --min_collateral 0 | tr -d '"')
reserve() { # asset index c_factor l_factor
  inv "$POOL" operator queue_set_reserve --asset "$1" --metadata "{\"index\":$2,\"decimals\":7,\"c_factor\":$3,\"l_factor\":$4,\"util\":8000000,\"max_util\":9500000,\"r_base\":100000,\"r_one\":500000,\"r_two\":5000000,\"r_three\":15000000,\"reactivity\":20,\"supply_cap\":\"170141183460469231731687303715884105727\",\"enabled\":true}" >/dev/null
  inv "$POOL" operator set_reserve --asset "$1" >/dev/null
}
reserve "$USDC" 0 9500000 9500000
reserve "$RWA" 1 $((MAX_LTV_BPS * 1000)) $((MAX_LTV_BPS * 1000))
inv "$RWA" "$ISS" set_authorized --id "$POOL" --authorize true >/dev/null

log "$CODE: fund the backstop (join the comet LP) and open the pool"
inv "$BLND" blnd-issuer mint --to "$OP" --amount $((BACKSTOP_BLND * 11000000)) >/dev/null
BEFORE=$(inv "$LP" operator balance --id "$OP" | tr -d '"')
inv "$LP" operator join_pool --pool_amount_out "$LP_UNIT" --user "$OP" \
  --max_amounts_in "[\"$((BACKSTOP_BLND * 11000000))\",\"$((BACKSTOP_USDC * 11000000))\"]" >/dev/null
AFTER=$(inv "$LP" operator balance --id "$OP" | tr -d '"')
inv "$BACKSTOP" operator deposit --from "$OP" --pool_address "$POOL" --amount "$((AFTER - BEFORE))" >/dev/null
inv "$POOL" operator set_status --pool_status 0 >/dev/null

log "$CODE: guard becomes pool admin"
GUARD=$(stellar contract deploy --wasm $W/guard.wasm --source operator $N -- --admin "$OP" \
  --config "{\"pool\":\"$POOL\",\"rwa\":\"$RWA\",\"debt_asset\":\"$USDC\",\"oracle\":\"$ORACLE\",\"max_nav_age\":$MAX_NAV_AGE,\"shortfall_tolerance\":\"10\"}")
inv "$POOL" operator propose_admin --new_admin "$GUARD" >/dev/null
inv "$GUARD" operator accept_pool_admin >/dev/null
inv "$GUARD" operator set_liquidity_score --score "$LIQUIDITY_SCORE" >/dev/null

log "$CODE: issue to the borrower, authorize the liquidator, lender supplies USDC"
for k in "$BOR" liquidator; do
  stellar tx new change-trust --source-account "$k" --line "$CODE:$ISSUER" $N >/dev/null || true
  inv "$RWA" "$ISS" set_authorized --id "$(addr "$k")" --authorize true >/dev/null
done
stellar tx new change-trust --source-account "$BOR" --line "USDC:$USDC_ISSUER" $N >/dev/null || true
inv "$RWA" "$ISS" mint --to "$(addr "$BOR")" --amount $((SUPPLY * 10000000)) >/dev/null
inv "$POOL" "$LEN" submit --from "$(addr "$LEN")" --spender "$(addr "$LEN")" --to "$(addr "$LEN")" \
  --requests "[{\"request_type\":0,\"address\":\"$USDC\",\"amount\":\"$((LENDER_USDC * 10000000))\"}]" >/dev/null

cat > "deployments/markets/$CODE.json" <<JSON
{
  "code": "$CODE",
  "name": "${DISPLAY_NAME:-$ASSET_NAME}",
  "guard": "$GUARD",
  "pool": "$POOL",
  "nav_oracle": "$ORACLE",
  "rwa": "$RWA",
  "rwa_asset": "$CODE:$ISSUER",
  "issuer": "$ISSUER",
  "issuer_key": "$ISS",
  "borrower": "$(addr "$BOR")",
  "borrower_key": "$BOR",
  "lender": "$(addr "$LEN")"
}
JSON
log "$CODE: done"
cat "deployments/markets/$CODE.json"
