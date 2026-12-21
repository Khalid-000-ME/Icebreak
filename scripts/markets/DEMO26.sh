# DEMO26: demo test bond, NOT a real business. Exists to show a live
# liquidation on testnet: its issuer publishes a lower NAV in liquidation_demo.sh.
ASSET_NAME="Demo test bond (not a real business)"
NAV=10000000                 # starts at 1.00 USD
COUPON_BPS=500
MATURITY=1814313600
SUPPLY=10000
MAX_LTV_BPS=5000
LIQUIDITY_SCORE=0
LENDER_USDC=900
COLLATERAL=200               # DEMO26 the borrower posts
BORROW=90                    # USDC borrowed: 90% of the 100 USDC limit
