#!/usr/bin/env bash
# Issuer actions on a market's asset, then a guard sync so the pool reacts at once
# (pass --no-sync to leave the reaction to the watcher).
#   bash scripts/issuer.sh <CODE> freeze            # de-authorize the pool's balance
#   bash scripts/issuer.sh <CODE> unfreeze          # re-authorize it
#   bash scripts/issuer.sh <CODE> clawback <amount> # claw (7 decimals) back out of the pool
#   bash scripts/issuer.sh <CODE> restore <amount>  # issuer mints back into the pool
#   bash scripts/issuer.sh <CODE> nav <price>       # publish a NAV (7 decimals, 10000000 = 1.00)
#   bash scripts/issuer.sh <CODE> approve <G...> [tokens]  # approve an investor's trustline (the web app's
#                                                   # "Request approval"), optionally allocating whole bonds
#   bash scripts/issuer.sh <CODE> pending           # list investors waiting for approval
#   bash scripts/issuer.sh <CODE> freeze-holder <G...>    # freeze one investor's bonds (not the pool's)
#   bash scripts/issuer.sh <CODE> unfreeze-holder <G...>  # unfreeze them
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
  approve)
    WHO=${2:?investor address}
    inv "$RWA" "$ISS" set_authorized --id "$WHO" --authorize true
    if [[ -n "${3:-}" && "$3" != --* ]]; then
      [[ "$3" =~ ^[0-9]+(\.[0-9]{1,7})?$ ]] || { echo "tokens must be a number, e.g. 100" >&2; exit 1; }
      inv "$RWA" "$ISS" mint --to "$WHO" --amount "$(awk -v t="$3" 'BEGIN { printf "%.0f", t * 10000000 }')"
    fi
    exit 0 ;;  # an investor approval doesn't change the pool, so no sync
  freeze-holder|unfreeze-holder)
    WHO=${2:?investor address}
    [[ "$WHO" =~ ^G[A-Z2-7]{55}$ ]] || { echo "need a full G... account address" >&2; exit 1; }
    inv "$RWA" "$ISS" set_authorized --id "$WHO" --authorize "$([[ $1 == freeze-holder ]] && echo false || echo true)"
    exit 0 ;;  # an investor's own bonds aren't the pool's collateral, so no sync
  pending)
    curl -s "https://horizon-testnet.stellar.org/accounts?asset=$(mkt "$M" rwa_asset)&limit=200" \
      | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const [c,i]=process.argv[1].split(":");
          for(const a of JSON.parse(s)._embedded.records){const b=a.balances.find(x=>x.asset_code===c&&x.asset_issuer===i);
          if(b&&b.is_authorized===false&&Number(b.balance)===0)console.log(a.id)}})' "$(mkt "$M" rwa_asset)"
    exit 0 ;;
  *) echo "usage: issuer.sh <CODE> freeze|unfreeze|clawback <amount>|restore <amount>|nav <price>|approve <G...> [tokens]|pending|freeze-holder <G...>|unfreeze-holder <G...> [--no-sync]" >&2; exit 1 ;;
esac
[[ " $* " == *" --no-sync "* ]] || inv "$GUARD" operator sync
