#!/usr/bin/env bash
# Liquidate an unhealthy borrower through a market's guard.
#   bash scripts/liquidate.sh <CODE> start <borrower> [percent]   # open the Blend auction
#   bash scripts/liquidate.sh <CODE> fill  <borrower> <max_repay> # fill it (issuer-authorized liquidator only);
#                                                                 # wait ~200 ledgers after start for the full lot
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
M=${1:?usage: liquidate.sh <CODE> start|fill ...}; shift
GUARD=$(mkt "$M" guard); LIQ=$(shared liquidator)
case "${1:-}" in
  start) inv "$GUARD" liquidator start_liquidation --user "${2:?borrower}" --percent "${3:-100}" ;;
  fill)  inv "$GUARD" liquidator fill_liquidation --liquidator "$LIQ" --user "${2:?borrower}" --max_repay "${3:?max_repay}" ;;
  *) echo "usage: liquidate.sh <CODE> start <borrower> [percent] | fill <borrower> <max_repay>" >&2; exit 1 ;;
esac
