# RWA Guard

**Keeps a Blend lending pool safe when its collateral is a regulated real-world asset whose issuer can freeze, allowlist or claw it back.**

Tokenized bonds and funds on Stellar are usually issued with `AUTH_REQUIRED`, `AUTH_REVOCABLE` and `CLAWBACK_ENABLED`. Blend assumes collateral can always move and is always where its books say it is. An issuer's powers break both assumptions:

- When the issuer **freezes** the pool's balance, the collateral can't move. Borrowing against it continues, and liquidations can't deliver it.
- When the issuer **claws back** collateral from the pool, Blend's books still count tokens the pool no longer holds.
- If the issuer stops publishing **NAV**, Blend keeps valuing loans at the last NAV for up to 24 hours.

RWA Guard is the admin of the Blend pool. It watches the asset's real on-chain state and moves the pool's status to match, and it gives liquidators a route that respects the issuer's allowlist.

**Who it's for:**
- Lenders and pool curators who want to accept tokenized RWAs as collateral on Blend.
- RWA issuers who need a DeFi venue that respects their compliance controls.

## The asset

| | |
|---|---|
| Asset | **DELI26**: Corner Deli LLC revenue bond |
| NAV | 1.00 USD per token, published on-chain by the issuer |
| Coupon | 7.6% a year |
| Maturity | 2027-06-30 |
| Supply | 100,000 |
| Collateral factor | 50% |
| Issuer flags | `AUTH_REQUIRED`, `AUTH_REVOCABLE`, `CLAWBACK_ENABLED`, read live from Horizon |

DELI26 is a **classic Stellar asset** used through its Stellar Asset Contract. The freeze and clawback are the network's own issuer powers, not code we wrote.

## How it works

```
Issuer (DELI26) --set_authorized / clawback--> Stellar Asset Contract
      |                                             |
      | publish_nav                                 | authorized(pool), balance(pool)
      v                                             v
 nav_oracle (SEP-40) <--lastprice-- Blend v2 pool <--set_status-- guard (pool admin)
      |                                   ^                        ^
      +--USDC--> Reflector                | submit                 | sync (keeper, anyone)
                                    lender / borrower / liquidator
```

**[contracts/nav_oracle](contracts/nav_oracle/src/lib.rs)** is the pool's single SEP-40 price feed:
- **DELI26:** the issuer's NAV, stored with its timestamp, plus the bond terms.
- **USDC:** read live from **Reflector** (`CCYOZJCO…`), rescaled from 14 to 7 decimals. Reflector's own timestamp is passed through unchanged.

**[contracts/guard](contracts/guard/src/lib.rs)** is the Blend pool's admin. `sync()` can be called by anyone, and the keeper calls it on a schedule:

| On-chain state the guard reads | Pool status it sets |
|---|---|
| Issuer de-authorized the pool (`authorized(pool) == false`) | **4, admin frozen:** no borrowing and no new supply |
| Pool's real DELI26 balance is below the reserve's books (clawback) | **4, admin frozen** |
| NAV is older than `max_nav_age` (24 h), or risk score ≥ 90 | **2, on ice:** no borrowing |
| All clear again, after the guard set the status | **0, active** |

The guard only lifts statuses it set itself. A fresh NAV can score at most 80, so with an unfrozen, fully backed asset only a stale NAV puts the pool on ice. `propose_pool_admin` hands the pool to a new admin, for example an upgraded guard.

The **liquidation route** has two steps:
- `start_liquidation` opens Blend's Dutch auction.
- `fill_liquidation` fills it, repays the debt and withdraws the seized DELI26 to the liquidator, all in one Blend `submit`.

Both steps refuse while the asset is frozen, short, or priced from a stale NAV, and the fill only runs for liquidators the **issuer has authorized**. Blend's own auction fill is still permissionless. Even so, collateral can only leave the pool for authorized accounts, because the Stellar Asset Contract enforces the issuer's authorization on every transfer.

The **risk score** (0–100) adds up these parts:
- clawback +25, revocable +15, auth required +5;
- NAV age, up to +15 (stale: +40);
- exit liquidity, up to +20.

A frozen asset or any shortfall sets the score to 100. Today DELI26 scores **65**, since it has every issuer power and no secondary market. The score drives the pool's status. It does **not** change Blend's collateral factor, because Blend time-locks that change for a week.

The **keeper** ([scripts/keeper.sh](scripts/keeper.sh)) runs at least daily:
1. Reads the issuer's flags from Horizon and attests them on-chain. Contracts can't read classic account flags.
2. Republishes the issuer's NAV.
3. Calls `sync`.

## Blend

The pool runs on **Blend v2's own contracts**: the pool, backstop, pool factory and emitter wasm installed on testnet, deployed from their hashes (see [wasm/SHA256SUMS](wasm/SHA256SUMS)), plus Blend's comet LP.

A new Blend pool only lends once its backstop holds roughly 160k BLND of LP. Blend's testnet faucet gives 5,000 BLND once per account, so this project deploys **its own instance** of the Blend protocol from those unchanged wasm files, with its own testnet BLND in the backstop. Blend's testnet USDC (from Blend's faucet) is the lending asset.

## Testnet deployment

All IDs are in [deployments/testnet.json](deployments/testnet.json).

| Contract | ID |
|---|---|
| Guard | [`CDQTZWPO2X2ENUE4VPYEOHZKUGXUUSLF2EUEJFV3P3RNS57F7FYAZ4UO`](https://stellar.expert/explorer/testnet/contract/CDQTZWPO2X2ENUE4VPYEOHZKUGXUUSLF2EUEJFV3P3RNS57F7FYAZ4UO) |
| Blend pool | [`CDJOK5675CG2QBRY5OJICOCM2CJMMTPHYVPRWTOSPZ5AUJHXN562NWE2`](https://stellar.expert/explorer/testnet/contract/CDJOK5675CG2QBRY5OJICOCM2CJMMTPHYVPRWTOSPZ5AUJHXN562NWE2) |
| nav_oracle | [`CAWHYZAIZYM2I6USXLMGI346NZVI4KTEXGH2INUHPTDM2KUHJKKO4ZQY`](https://stellar.expert/explorer/testnet/contract/CAWHYZAIZYM2I6USXLMGI346NZVI4KTEXGH2INUHPTDM2KUHJKKO4ZQY) |
| DELI26 (SAC) | [`CCPV227UHQBSCVQ4LMUYEH3Y5O2HGEWJKNNZO7NTNSA3373M7KMWFGD6`](https://stellar.expert/explorer/testnet/contract/CCPV227UHQBSCVQ4LMUYEH3Y5O2HGEWJKNNZO7NTNSA3373M7KMWFGD6) |
| DELI26 issuer | [`GAH3S7C23AUPTBQISSTEJKBDM6OAAS6S7DPX2K4RKVGJ5AVFUHUHKH6A`](https://stellar.expert/explorer/testnet/account/GAH3S7C23AUPTBQISSTEJKBDM6OAAS6S7DPX2K4RKVGJ5AVFUHUHKH6A) |
| Blend backstop | [`CASD4U4XZENQXVMRAKII7QV2YNHTSHBJQ7IPBR3FJT5DB46S5WQW6XZM`](https://stellar.expert/explorer/testnet/contract/CASD4U4XZENQXVMRAKII7QV2YNHTSHBJQ7IPBR3FJT5DB46S5WQW6XZM) |
| Blend pool factory | [`CDJT2XGDSJG6UYJCQTOLOJQNNC7D6UHRPIODY7I5VQ7UPSO76WRVGUAK`](https://stellar.expert/explorer/testnet/contract/CDJT2XGDSJG6UYJCQTOLOJQNNC7D6UHRPIODY7I5VQ7UPSO76WRVGUAK) |

Live run of `scripts/demo.sh` (full output in [deployments/demo-run.txt](deployments/demo-run.txt)):

| Step | Transaction |
|---|---|
| Deli posts 1,000 DELI26 and borrows 400 USDC | [`8308c854…`](https://stellar.expert/explorer/testnet/tx/8308c8541201d8f74f06ccd05f6ebeae03fdba979b327eb77c9ee816afdc0fc6) |
| Issuer freezes the pool's DELI26 | [`7f4cb3cf…`](https://stellar.expert/explorer/testnet/tx/7f4cb3cfaa3dab1653b1661fbd1c0a6319bef16827e86a299347ea0b3ece6f57) |
| `sync`: frozen, pool status 0 → 4 | [`66248640…`](https://stellar.expert/explorer/testnet/tx/66248640ba424ade2d999fa0c8a107e5818a9f2a9fe5ac30a144450e0cab7958) |
| Deli borrows 50 USDC within its limit | refused: Blend `InvalidPoolStatus` (#1206) |
| Issuer unfreezes | [`8151fd98…`](https://stellar.expert/explorer/testnet/tx/8151fd98c86eb831badd17be9cdb34467b89419689c7a330a049bea07c38226c) |
| `sync`: pool status 4 → 0 | [`bd496202…`](https://stellar.expert/explorer/testnet/tx/bd4962023755f796dfe51b3b06e9f45979ff4a2dc1266825ef5bba7ae425c070) |
| Same 50 USDC borrow succeeds | [`9f89f72e…`](https://stellar.expert/explorer/testnet/tx/9f89f72e2015646b310a3241833d2c03c2404db4e42577cd2cdd0a40f86a5b08) |
| Issuer claws 100 DELI26 out of the pool | [`0837f388…`](https://stellar.expert/explorer/testnet/tx/0837f3888c7c6b8af79f6be559cab033c2d6295c260cf9958df4ed03154c9cf9) |
| `sync`: shortfall 100 DELI26, status 0 → 4 | [`c49392ba…`](https://stellar.expert/explorer/testnet/tx/c49392ba589c97cab3ac50193cd849d5999e40298fe5b5825695c4a3edf5ca1a) |
| Issuer restores 100 DELI26 to the pool | [`c8c2350d…`](https://stellar.expert/explorer/testnet/tx/c8c2350d600caede7566d2fdf8e1a441bc58637da6b7a2a4ef1e24b2df420e62) |
| `sync`: shortfall cleared, status 4 → 0 | [`4ce1a9ae…`](https://stellar.expert/explorer/testnet/tx/4ce1a9ae3cc912240b2c8bfd51cad72cbff017f21cdcd370c2a4f6a3027d3cc7) |

## How to run

Requirements: Rust with the `wasm32v1-none` target, [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.x, `bash`, `curl` and `openssl`. You don't need any secrets. The scripts create and fund their own testnet keys in `~/.config/rwaguard` (set `RWAGUARD_CONFIG` to change it).

```bash
cargo test                # 12 tests; guard tests run against Blend's real v2 wasm
bash scripts/deploy.sh    # deploy the full stack to testnet with your own keys; writes deployments/testnet.json
bash scripts/demo.sh      # the demo: borrow, issuer freeze/unfreeze, clawback/restore, with guard syncs
```

**Web app** (view-only, reads the live contracts from the browser):

```bash
cd web && npm install && npm run dev     # http://localhost:5173 (or --port 4173 if busy)
```

Pages: **Overview** (landing), **Dashboard** (pool status, risk breakdown, the Corner Deli's loan, prices, reserves), **Activity** (every issuer, keeper and guard event with transaction links) and **How it works**. It reads whichever deployment is in `deployments/testnet.json`.

`deploy.sh` must run first. The other scripts act on the deployment it writes, using the keys it created:

```bash
bash scripts/keeper.sh                         # attest issuer flags, republish NAV, sync: run at least daily
bash scripts/issuer.sh freeze|unfreeze|clawback <amt>|restore <amt>|nav <price>
bash scripts/liquidate.sh start <borrower> [percent]
bash scripts/liquidate.sh fill  <borrower> <max_repay>
```

Blend rejects prices older than 24 hours, so a deployment needs `keeper.sh` at least once a day to keep working.

The asset's parameters are in [scripts/params.sh](scripts/params.sh).

## Status and limits

- **Unaudited.** For testnet use only.
- **Self-deployed Blend.** The Blend code is unchanged, but this deployment is ours, not Blend's official testnet deployment. The BLND in its backstop is our own testnet token.
- **The keeper is a trust point.** It attests the issuer's flags. Freeze and clawback detection don't depend on it: both are read on-chain from the asset contract.
- **No exit market.** There's no Curve or AXIS route, because DELI26 has no secondary market. Its liquidity score is 0, and it is stated honestly in the risk score.
- **Clawback response.** On a clawback the guard freezes the pool. Recovering the gap is left to the issuer and pool operator, either by returning tokens or through Blend's bad-debt process. The guard can't rewrite Blend positions.
- **Liquidation tested locally only.** The liquidation path is covered by tests against Blend's wasm but hasn't been run on testnet. It needs a real NAV drop to make a position unhealthy, and we won't fake one.

## Credits

The revenue-bond collateral idea comes from the author's earlier project Tally, on Ethereum and Hedera. All code here is new for Stellar. Blend v2 contracts are by Blend (MIT license); this repository uses their compiled wasm unchanged.

## License

MIT for the code in `contracts/` and `scripts/`.
