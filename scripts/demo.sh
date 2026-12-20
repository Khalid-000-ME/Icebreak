#!/usr/bin/env bash
# Live demo on testnet against deployments/testnet.json. Every step is a real
# transaction signed by the role's own key: no simulated state.
#   1. The Corner Deli posts 1,000 DELI26 and borrows 400 USDC.
#   2. Issuer freezes the pool's DELI26 -> sync -> pool frozen; a 50 USDC borrow
#      within the Deli's limit is refused. Unfreeze -> sync -> the same borrow works.
#   3. Issuer claws 100 DELI26 out of the pool -> sync -> shortfall, pool frozen.
#      Issuer mints the 100 back to the pool -> sync -> pool active again.
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
N="--network testnet"
j() { grep "\"$1\"" deployments/testnet.json | sed -E 's/.*: "([^"]+)".*/\1/'; }
POOL=$(j pool); GUARD=$(j guard); RWA=$(j rwa); DELI=$(j deli)
step() { printf '\n== %s\n' "$*"; }
inv() { local id=$1 src=$2; shift 2; stellar contract invoke --id "$id" --source "$src" $N -- "$@" 2>&1 \
  | grep -E 'tx/|^\{|^"|error' | sed -E 's#.*explorer/testnet/tx/#tx #'; }
borrow() { inv "$POOL" deli submit --from "$DELI" --spender "$DELI" --to "$DELI" \
  --requests "[{\"request_type\":4,\"address\":\"$USDC\",\"amount\":\"$1\"}]"; }

step "Deli posts 1,000 DELI26 and borrows 400 USDC"
inv "$POOL" deli submit --from "$DELI" --spender "$DELI" --to "$DELI" --requests \
  "[{\"request_type\":2,\"address\":\"$RWA\",\"amount\":\"10000000000\"},{\"request_type\":4,\"address\":\"$USDC\",\"amount\":\"4000000000\"}]"
step "Risk"
inv "$GUARD" operator risk

step "Issuer freezes the pool's DELI26, guard syncs"
inv "$RWA" issuer set_authorized --id "$POOL" --authorize false
inv "$GUARD" operator sync
step "Deli borrows 50 more USDC (inside its 500 limit): refused, Blend InvalidPoolStatus #1206"
borrow 500000000
step "Issuer unfreezes, guard syncs"
inv "$RWA" issuer set_authorized --id "$POOL" --authorize true
inv "$GUARD" operator sync
step "Same 50 USDC borrow now succeeds"
borrow 500000000

step "Issuer claws 100 DELI26 back out of the pool, guard syncs"
inv "$RWA" issuer clawback --from "$POOL" --amount 1000000000
inv "$GUARD" operator sync
step "Issuer restores the 100 DELI26 to the pool, guard syncs"
inv "$RWA" issuer mint --to "$POOL" --amount 1000000000
inv "$GUARD" operator sync
