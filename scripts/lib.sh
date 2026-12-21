# Shared helpers for the deployment scripts. Source after params.sh.
N="--network testnet"
log() { printf '\n== %s\n' "$*" >&2; }
inv() { local id=$1 src=$2; shift 2; stellar contract invoke --id "$id" --source "$src" $N -- "$@"; }
addr() { stellar keys address "$1"; }
key() { stellar keys address "$1" >/dev/null 2>&1 || stellar keys generate "$1" $N --fund >/dev/null; }
faucet() { # Blend testnet faucet: trustlines + 1,000 USDC + 5,000 BLND, once per account
  curl -s -m 60 "$BLEND_FAUCET/getAssets?userId=$(addr "$1")" \
    | stellar tx sign --sign-with-key "$1" $N | stellar tx send $N >/dev/null || echo "faucet: $1 already funded" >&2
}
# Read a field from a flat JSON file: jget <file> <field>
jget() { grep "\"$2\"" "$1" | head -1 | sed -E 's/.*: "?([^",]+)"?,?$/\1/'; }
shared() { jget deployments/testnet.json "$1"; }
mkt() { jget "deployments/markets/$1.json" "$2"; }
markets() { ls deployments/markets/*.json 2>/dev/null | xargs -n1 basename | sed 's/\.json$//'; }
