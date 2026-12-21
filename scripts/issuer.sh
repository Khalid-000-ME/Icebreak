#!/usr/bin/env bash
# Issuer actions on a market's asset, then a guard sync so the pool reacts at once
# (pass --no-sync to leave the reaction to the watcher).
#   bash scripts/issuer.sh <CODE> freeze            # de-authorize the pool's balance
#   bash scripts/issuer.sh <CODE> unfreeze          # re-authorize it
#   bash scripts/issuer.sh <CODE> clawback <amount> # claw (7 decimals) back out of the pool
#   bash scripts/issuer.sh <CODE> restore <amount>  # issuer mints back into the pool
#   bash scripts/issuer.sh <CODE> nav <price>       # publish a NAV (7 decimals, 10000000 = 1.00)
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
M=${1:?usage: issuer.sh <CODE> freeze|unfreeze|clawback <amt>|restore <amt>|nav <price> [--no-sync]}; shift
POOL=$(mkt "$M" pool); RWA=$(mkt "$M" rwa); GUARD=$(mkt "$M" guard); ORACLE=$(mkt "$M" nav_oracle); ISS=$(mkt "$M" issuer_key)
case "${1:-}" in
  freeze)   inv "$RWA" "$ISS" set_authorized --id "$POOL" --authorize false ;;
  unfreeze) inv "$RWA" "$ISS" set_authorized --id "$POOL" --authorize true ;;
  clawback) inv "$RWA" "$ISS" clawback --from "$POOL" --amount "${2:?amount}" ;;
  restore)  inv "$RWA" "$ISS" mint --to "$POOL" --amount "${2:?amount}" ;;
  nav)      inv "$ORACLE" "$ISS" publish_nav --asset "$RWA" --nav "${2:?price}" ;;
  *) echo "usage: issuer.sh <CODE> freeze|unfreeze|clawback <amount>|restore <amount>|nav <price> [--no-sync]" >&2; exit 1 ;;
esac
[[ " $* " == *" --no-sync "* ]] || inv "$GUARD" operator sync
