#!/usr/bin/env bash
# Keeper: run on a schedule (at least daily). For every market in deployments/markets/:
#   1. Reads the issuer account's real flags from Horizon and attests them.
#   2. Republishes the issuer's NAV (scripts/markets/<CODE>.sh) so Blend never sees it stale.
#   3. Calls guard.sync, which sets the pool status from on-chain state.
#   bash scripts/keeper.sh            # all markets
#   bash scripts/keeper.sh DELI26     # one market
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
rc=0
for M in ${1:-$(markets)}; do
  # Each market runs in its own subshell that stops at its first error; one market failing (say Horizon errors)
  # still lets the next one keep its NAV fresh. (Not "( ... ) || ...": that form switches set -e off inside.)
  set +e
  ( set -e
    source "scripts/markets/$M.sh"
    GUARD=$(mkt "$M" guard); ORACLE=$(mkt "$M" nav_oracle); RWA=$(mkt "$M" rwa)
    ISSUER=$(mkt "$M" issuer); ISS=$(mkt "$M" issuer_key)
    FLAGS=$(curl -fsS -m 30 "https://horizon-testnet.stellar.org/accounts/$ISSUER" | tr -d ' \n' | grep -o '"flags":{[^}]*}' || true)
    flag() { echo "$FLAGS" | grep -o "\"$1\":[a-z]*" | cut -d: -f2 || true; }
    REQ=$(flag auth_required); REV=$(flag auth_revocable); CLAW=$(flag auth_clawback_enabled)
    # No network or a Horizon error gives no flags: stop with an error rather than attest nonsense.
    for v in "$REQ" "$REV" "$CLAW"; do [[ "$v" == true || "$v" == false ]] || { echo "$M: could not read the issuer's flags from Horizon" >&2; exit 1; }; done
    echo "$M issuer flags (Horizon): required=$REQ revocable=$REV clawback=$CLAW"
    inv "$GUARD" operator attest_issuer --auth_required "$REQ" --auth_revocable "$REV" --clawback_enabled "$CLAW" >/dev/null
    inv "$ORACLE" "$ISS" publish_nav --asset "$RWA" --nav "$NAV" >/dev/null
    echo "$M NAV published: $NAV"
    S=$(inv "$GUARD" operator sync) # its own command, so a failed sync fails the run
    echo "$M status: $S" )
  [ $? -eq 0 ] || { echo "$M: FAILED" >&2; rc=1; }
  set -e
done
exit $rc
