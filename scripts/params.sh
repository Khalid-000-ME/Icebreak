# Network constants and shared settings. Per-asset parameters: scripts/markets/<CODE>.sh

# --- Guard settings (all markets) ---
MAX_NAV_AGE=86400            # NAV must be republished daily (Blend rejects prices older than 24h)

# --- Market seed ---
BACKSTOP_BLND=1000000        # BLND in our backstop LP
BACKSTOP_USDC=50             # USDC in our backstop LP

# --- Stellar testnet: third-party contracts ---
USDC_ISSUER=GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56
USDC=CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU       # Blend testnet USDC
REFLECTOR=CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63  # Reflector external CEX/DEX feed
REDSTONE=CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3   # RedStone push adapter (8 decimals)
CHAINLINK=CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4  # Chainlink Data Feeds proxy (answers at 18 decimals)
CHAINLINK_USDC=01a80ff216000332000000000000000000000000000000000000000000000000  # its USDC/USD feed id

# --- USDC price_guard: at least two of the three feeds fresh, all fresh ones within 2 % of their median ---
PG_MAX_AGE=86400             # same 24 h limit Blend applies to every price
PG_MIN_SOURCES=2
PG_MAX_DEVIATION_BPS=200
BLEND_FAUCET=https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com
H_POOL=a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e
H_FACTORY=31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9
H_BACKSTOP=c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2
H_EMITTER=438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89

# Keys for this deployment live in their own Stellar CLI config directory.
export XDG_CONFIG_HOME="${RWAGUARD_CONFIG:-$HOME/.config/rwaguard}"
