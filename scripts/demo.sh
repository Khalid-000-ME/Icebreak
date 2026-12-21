#!/usr/bin/env bash
# Live issuer-powers demo on testnet (default market DELI26). Every step is a
# real transaction signed by the role's own key: no simulated state.
#   1. The borrower posts COLLATERAL and borrows BORROW USDC (scripts/markets/<CODE>.sh).
#   2. Issuer freezes the pool's balance -> sync -> pool frozen; a 50 USDC borrow
#      within the limit is refused. Unfreeze -> sync -> the same borrow works.
#   3. Issuer claws 100 back out of the pool -> sync -> shortfall, pool frozen.
#      Issuer mints the 100 back to the pool -> sync -> pool active again.
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
M=${1:-DELI26}
source "scripts/markets/$M.sh"
POOL=$(mkt "$M" pool); GUARD=$(mkt "$M" guard); RWA=$(mkt "$M" rwa)
BOR=$(mkt "$M" borrower_key); B=$(mkt "$M" borrower); ISS=$(mkt "$M" issuer_key)
step() { printf '\n== %s\n' "$*"; }
run() { local id=$1 src=$2; shift 2; stellar contract invoke --id "$id" --source "$src" $N -- "$@" 2>&1 \
  | grep -E 'tx/|^\{|^"|^[0-9]|error' | sed -E 's#.*explorer/testnet/tx/#tx #'; }
borrow() { run "$POOL" "$BOR" submit --from "$B" --spender "$B" --to "$B" \
  --requests "[{\"request_type\":4,\"address\":\"$USDC\",\"amount\":\"$1\"}]"; }

step "$M borrower posts $COLLATERAL $M and borrows $BORROW USDC"
run "$POOL" "$BOR" submit --from "$B" --spender "$B" --to "$B" --requests \
  "[{\"request_type\":2,\"address\":\"$RWA\",\"amount\":\"$((COLLATERAL * 10000000))\"},{\"request_type\":4,\"address\":\"$USDC\",\"amount\":\"$((BORROW * 10000000))\"}]"
step "Risk"
run "$GUARD" operator risk

step "Issuer freezes the pool's $M, guard syncs"
run "$RWA" "$ISS" set_authorized --id "$POOL" --authorize false
run "$GUARD" operator sync
step "Borrower borrows 50 more USDC (inside its limit): refused, Blend InvalidPoolStatus #1206"
borrow 500000000
step "Issuer unfreezes, guard syncs"
run "$RWA" "$ISS" set_authorized --id "$POOL" --authorize true
run "$GUARD" operator sync
step "Same 50 USDC borrow now succeeds"
borrow 500000000

step "Issuer claws 100 $M back out of the pool, guard syncs"
run "$RWA" "$ISS" clawback --from "$POOL" --amount 1000000000
run "$GUARD" operator sync
step "Issuer restores the 100 $M to the pool, guard syncs"
run "$RWA" "$ISS" mint --to "$POOL" --amount 1000000000
run "$GUARD" operator sync
