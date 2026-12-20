#!/usr/bin/env bash
# Issuer actions on DELI26, then a guard sync so the pool reacts at once.
#   bash scripts/issuer.sh freeze            # de-authorize the pool's DELI26 balance
#   bash scripts/issuer.sh unfreeze          # re-authorize it
#   bash scripts/issuer.sh clawback <amount> # claw DELI26 (7 decimals) back out of the pool
#   bash scripts/issuer.sh restore <amount>  # issuer mints DELI26 back into the pool
#   bash scripts/issuer.sh nav <price>       # publish a new NAV (7 decimals, e.g. 10000000 = 1.00)
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
N="--network testnet"
j() { grep "\"$1\"" deployments/testnet.json | sed -E 's/.*: "([^"]+)".*/\1/'; }
POOL=$(j pool); RWA=$(j rwa); GUARD=$(j guard); ORACLE=$(j nav_oracle)
inv() { local id=$1 src=$2; shift 2; stellar contract invoke --id "$id" --source "$src" $N -- "$@"; }
case "${1:-}" in
  freeze)   inv "$RWA" issuer set_authorized --id "$POOL" --authorize false ;;
  unfreeze) inv "$RWA" issuer set_authorized --id "$POOL" --authorize true ;;
  clawback) inv "$RWA" issuer clawback --from "$POOL" --amount "${2:?amount}" ;;
  restore)  inv "$RWA" issuer mint --to "$POOL" --amount "${2:?amount}" ;;
  nav)      inv "$ORACLE" issuer publish_nav --asset "$RWA" --nav "${2:?price}" ;;
  *) echo "usage: issuer.sh freeze|unfreeze|clawback <amount>|restore <amount>|nav <price>" >&2; exit 1 ;;
esac
inv "$GUARD" operator sync
