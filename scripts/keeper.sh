#!/usr/bin/env bash
# Keeper: run on a schedule (at least daily).
#   1. Reads the issuer account's real flags from Horizon and attests them.
#   2. Republishes the issuer's NAV (from params.sh) so Blend never sees it stale.
#   3. Calls guard.sync, which sets the pool status from on-chain state.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
N="--network testnet"
j() { grep "\"$1\"" deployments/testnet.json | sed -E 's/.*: "([^"]+)".*/\1/'; }
GUARD=$(j guard); ORACLE=$(j nav_oracle); RWA=$(j rwa); ISSUER=$(j issuer)
inv() { local id=$1 src=$2; shift 2; stellar contract invoke --id "$id" --source "$src" $N -- "$@"; }

FLAGS=$(curl -s -m 30 "https://horizon-testnet.stellar.org/accounts/$ISSUER" | tr -d ' \n' | grep -o '"flags":{[^}]*}')
flag() { echo "$FLAGS" | grep -o "\"$1\":[a-z]*" | cut -d: -f2; }
REQ=$(flag auth_required); REV=$(flag auth_revocable); CLAW=$(flag auth_clawback_enabled)
echo "issuer flags (Horizon): required=$REQ revocable=$REV clawback=$CLAW"
inv "$GUARD" operator attest_issuer --auth_required "$REQ" --auth_revocable "$REV" --clawback_enabled "$CLAW" >/dev/null

inv "$ORACLE" issuer publish_nav --asset "$RWA" --nav "$NAV" >/dev/null
echo "NAV published: $NAV"
inv "$GUARD" operator sync
