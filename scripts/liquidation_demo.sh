#!/usr/bin/env bash
# Live liquidation on DEMO26 (a test bond, not a real business), on testnet:
#   1. The DEMO26 borrower posts 200 DEMO26 (limit 100 USDC at NAV 1.00) and borrows 90 USDC.
#   2. The DEMO26 issuer publishes NAV 0.50: borrowing power 50 < ~95 liabilities.
#   3. guard.start_liquidation opens Blend's Dutch auction; wait 200 ledgers for the full lot.
#   4. An account the issuer never authorized tries to fill: refused (NotAuthorizedByIssuer, #2).
#   5. The issuer-authorized liquidator fills: repays the debt, receives the DEMO26.
# Output: deployments/runs/liquidation-run.txt
set -uo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
M=DEMO26
source "scripts/markets/$M.sh"
POOL=$(mkt $M pool); GUARD=$(mkt $M guard); RWA=$(mkt $M rwa); ORACLE=$(mkt $M nav_oracle)
BOR=$(mkt $M borrower_key); B=$(mkt $M borrower); ISS=$(mkt $M issuer_key); LIQ=$(shared liquidator)
key outsider; OUT=$(addr outsider)
exec > >(tee deployments/runs/liquidation-run.txt) 2>&1
step() { printf '\n== %s\n' "$*"; }
run() { local id=$1 src=$2; shift 2; stellar contract invoke --id "$id" --source "$src" $N -- "$@" 2>&1 \
  | grep -E 'tx/|^\{|^"|^[0-9-]|rror' | sed -E 's#.*explorer/testnet/tx/#tx #'; }
ledger() { curl -s -m 30 -X POST https://soroban-testnet.stellar.org -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' | grep -o '"sequence":[0-9]*' | cut -d: -f2; }

step "$M borrower posts $COLLATERAL $M and borrows $BORROW USDC"
run "$POOL" "$BOR" submit --from "$B" --spender "$B" --to "$B" --requests \
  "[{\"request_type\":2,\"address\":\"$RWA\",\"amount\":\"$((COLLATERAL * 10000000))\"},{\"request_type\":4,\"address\":\"$USDC\",\"amount\":\"$((BORROW * 10000000))\"}]"
step "Issuer publishes NAV 0.50"
run "$ORACLE" "$ISS" publish_nav --asset "$RWA" --nav 5000000
step "Liquidator opens the auction through the guard"
run "$GUARD" liquidator start_liquidation --user "$B" --percent 100
START=$(ledger); echo "auction opened at ledger $START; waiting 200 ledgers (~17 min)"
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
