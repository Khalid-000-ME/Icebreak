#!/usr/bin/env bash
# Deploy a new USDC price_guard with the feeds in params.sh (Reflector, RedStone, Chainlink) and point every
# market's nav_oracle at it. The new guard must return a USDC price before any market is switched; Blend pools,
# positions and the old price_guard are untouched. Writes the new ID to deployments/testnet.json and keeps the
# old one as previous_price_guard.
#   bash scripts/replace_price_guard.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/params.sh
source scripts/lib.sh
OP=$(addr operator)
OLD=$(shared price_guard)
USDC=$(shared usdc)

log "build"
stellar contract build >/dev/null

log "deploy price_guard: Reflector + RedStone + Chainlink, any $PG_MIN_SOURCES fresh, within $PG_MAX_DEVIATION_BPS bps"
NEW=$(stellar contract deploy --wasm target/wasm32v1-none/release/price_guard.wasm --source operator $N -- \
  --admin "$OP" --config "{\"symbol\":\"USDC\",\"feeds\":[{\"Reflector\":[\"$REFLECTOR\",\"USDC\"]},{\"RedStone\":[\"$REDSTONE\",\"USDC\"]},{\"Chainlink\":[\"$CHAINLINK\",\"$CHAINLINK_USDC\"]}],\"max_age\":$PG_MAX_AGE,\"min_sources\":$PG_MIN_SOURCES,\"max_deviation_bps\":$PG_MAX_DEVIATION_BPS}")
echo "new price_guard: $NEW (old: $OLD)"

log "check the new price_guard before switching anything"
echo "readings: $(inv "$NEW" operator readings)"
PRICE=$(inv "$NEW" operator lastprice --asset '{"Other":"USDC"}')
echo "lastprice(USDC): $PRICE"
if [[ "$PRICE" == "null" || -z "$PRICE" ]]; then
  echo "the new price_guard returns no USDC price; no market was switched" >&2
  exit 1
fi

for M in $(markets); do
  ORACLE=$(mkt "$M" nav_oracle)
  log "$M: nav_oracle $ORACLE takes USDC from the new price_guard"
  inv "$ORACLE" operator set_source --asset "$USDC" --source "{\"Reflector\":[\"$NEW\",\"USDC\"]}" >/dev/null
  echo "$M nav_oracle lastprice(USDC): $(inv "$ORACLE" operator lastprice --asset "{\"Stellar\":\"$USDC\"}")"
done

sed -i -E "s/\"price_guard\": \"$OLD\",/\"price_guard\": \"$NEW\",\n  \"previous_price_guard\": \"$OLD\",/" deployments/testnet.json
grep -q "\"price_guard\": \"$NEW\"" deployments/testnet.json
echo "deployments/testnet.json: price_guard $NEW, previous_price_guard $OLD"
