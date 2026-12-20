# Real-world asset parameters (from the issuer) and network constants.

# --- The asset: Corner Deli LLC revenue bond ---
ASSET_CODE=DELI26
ASSET_NAME="Corner Deli LLC revenue bond"
NAV=10000000                 # NAV per token in USD, 7 decimals (1.00)
COUPON_BPS=760               # 7.6% a year
MATURITY=$(date -u -d "2027-06-30" +%s 2>/dev/null || echo 1814313600)   # 2027-06-30 UTC
SUPPLY=100000                # tokens issued
MAX_LTV_BPS=5000             # 50% collateral factor

# --- Guard settings ---
MAX_NAV_AGE=86400            # NAV must be republished daily (Blend rejects prices older than 24h)
LIQUIDITY_SCORE=0            # no secondary market exists for DELI26 yet

# --- Market seed ---
LENDER_USDC=900              # USDC the lender supplies to the pool
BACKSTOP_BLND=1000000        # BLND in our backstop LP
BACKSTOP_USDC=50             # USDC in our backstop LP

# --- Stellar testnet: third-party contracts ---
USDC_ISSUER=GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56
USDC=CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU       # Blend testnet USDC
REFLECTOR=CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63  # Reflector external CEX/DEX feed
BLEND_FAUCET=https://ewqw4hx7oa.execute-api.us-east-1.amazonaws.com
H_POOL=a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e
H_FACTORY=31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9
H_BACKSTOP=c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2
H_EMITTER=438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89

# Keys for this deployment live in their own Stellar CLI config directory.
export XDG_CONFIG_HOME="${RWAGUARD_CONFIG:-$HOME/.config/rwaguard}"
