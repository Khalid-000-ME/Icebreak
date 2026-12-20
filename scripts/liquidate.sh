#!/usr/bin/env bash
# Liquidate an unhealthy borrower through the guard.
#   bash scripts/liquidate.sh start <borrower> [percent]   # open the Blend auction
#   bash scripts/liquidate.sh fill  <borrower> <max_repay> # fill it (issuer-authorized liquidator only);
#                                                          # wait ~200 ledgers after start for the full lot
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
N="--network testnet"
j() { grep "\"$1\"" deployments/testnet.json | sed -E 's/.*: "([^"]+)".*/\1/'; }
GUARD=$(j guard); LIQ=$(j liquidator)
case "${1:-}" in
  start) stellar contract invoke --id "$GUARD" --source liquidator $N -- start_liquidation --user "${2:?borrower}" --percent "${3:-100}" ;;
  fill)  stellar contract invoke --id "$GUARD" --source liquidator $N -- fill_liquidation --liquidator "$LIQ" --user "${2:?borrower}" --max_repay "${3:?max_repay}" ;;
  *) echo "usage: liquidate.sh start <borrower> [percent] | fill <borrower> <max_repay>" >&2; exit 1 ;;
esac
