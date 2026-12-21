#!/usr/bin/env bash
# Live liquidation on DEMO26 (a test bond, not a real business), on testnet:
#   1. The DEMO26 borrower posts 200 DEMO26 (limit 100 USDC at NAV 1.00) and borrows 90 USDC.
#   2. The DEMO26 issuer publishes NAV 0.50: borrowing power 50 < ~95 liabilities.
#   3. guard.start_liquidation opens Blend's Dutch auction; wait 200 ledgers for the full lot.
#   4. An account the issuer never authorized tries to fill: refused (NotAuthorizedByIssuer, #2).
#   5. The issuer-authorized liquidator fills: repays the debt, receives the DEMO26.
# Output: deployments/runs/liquidation-run.txt
# --resume continues an auction that is already open (for example after a network drop), appending to the log.
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
M=DEMO26
source "scripts/markets/$M.sh"
POOL=$(mkt $M pool); GUARD=$(mkt $M guard); RWA=$(mkt $M rwa); ORACLE=$(mkt $M nav_oracle)
BOR=$(mkt $M borrower_key); B=$(mkt $M borrower); ISS=$(mkt $M issuer_key); LIQ=$(shared liquidator)
key outsider; OUT=$(addr outsider)
RESUME=0; [[ "${1:-}" == --resume ]] && RESUME=1
if (( RESUME )); then exec > >(tee -a deployments/runs/liquidation-run.txt) 2>&1
else exec > >(tee deployments/runs/liquidation-run.txt) 2>&1; fi
step() { printf '\n== %s\n' "$*"; }
# Retries a call up to 5 times when the network itself fails (not when the contract refuses).
run() {
  local id=$1 src=$2 out i; shift 2
  for i in 1 2 3 4 5; do
    out=$(stellar contract invoke --id "$id" --source "$src" $N -- "$@" 2>&1)
    grep -q "client error\|Connect\|timed out" <<<"$out" || break
    echo "network error, retrying in 15 s ($i/5)" >&2; sleep 15
  done
  grep -E 'tx/|^\{|^"|^[0-9-]|rror' <<<"$out" | sed -E 's#.*explorer/testnet/tx/#tx #'
}
# Latest ledger; waits and retries until the RPC answers, so a network drop can't end the wait early.
ledger() {
  local l
  while :; do
    l=$(curl -s -m 30 -X POST https://soroban-testnet.stellar.org -H "Content-Type: application/json" \
      -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | grep -o '"sequence":[0-9]*' | cut -d: -f2)
    [[ "$l" =~ ^[0-9]+$ ]] && { echo "$l"; return; }
    echo "RPC unreachable, retrying in 30 s" >&2; sleep 30
  done
}

if (( RESUME )); then
  step "Resuming the open auction"
  START=$(stellar contract invoke --id "$POOL" --source operator $N -- get_auction --auction_type 0 --user "$B" 2>/dev/null \
    | grep -o '"block":[0-9]*' | cut -d: -f2)
  [[ "$START" =~ ^[0-9]+$ ]] || { echo "no open liquidation auction for $B"; exit 1; }
  echo "auction opened at ledger $START"
else
step "$M borrower posts $COLLATERAL $M and borrows $BORROW USDC"
run "$POOL" "$BOR" submit --from "$B" --spender "$B" --to "$B" --requests \
  "[{\"request_type\":2,\"address\":\"$RWA\",\"amount\":\"$((COLLATERAL * 10000000))\"},{\"request_type\":4,\"address\":\"$USDC\",\"amount\":\"$((BORROW * 10000000))\"}]"
step "Issuer publishes NAV 0.50"
run "$ORACLE" "$ISS" publish_nav --asset "$RWA" --nav 5000000
step "Liquidator opens the auction through the guard"
run "$GUARD" liquidator start_liquidation --user "$B" --percent 100
START=$(ledger); echo "auction opened at ledger $START"
fi
echo "waiting until ledger $((START + 200)) for the full lot (~17 min from the start)"
while [ "$(ledger)" -lt $((START + 200)) ]; do sleep 30; done
step "Keep Reflector's USDC price and the NAV fresh, then an unauthorized account tries to fill"
run "$ORACLE" "$ISS" publish_nav --asset "$RWA" --nav 5000000
run "$GUARD" outsider fill_liquidation --liquidator "$OUT" --user "$B" --max_repay 1000000000
step "Issuer-authorized liquidator fills"
echo "liquidator $M before: $(run "$RWA" liquidator balance --id "$LIQ")"
run "$GUARD" liquidator fill_liquidation --liquidator "$LIQ" --user "$B" --max_repay 1000000000
echo "liquidator $M after:  $(run "$RWA" liquidator balance --id "$LIQ")"
step "Borrower position after"
run "$POOL" operator get_positions --address "$B"
