<p align="center"><img src="docs/images/banner.png" alt="RWA Guard: lend against real-world assets on Blend, even when the issuer can freeze or claw them back" width="100%"></p>

# RWA Guard

**[Live app](https://icebreakapp.vercel.app)** · **[Demo video](https://youtu.be/Xdx2J-nRijA)** · **[Verify it yourself](https://icebreakapp.vercel.app/verify.html)** · **[Proof on-chain](#proof-at-a-glance)** · **[Contracts](#testnet-deployment)**

**Live app:** https://icebreakapp.vercel.app (reads Stellar testnet from your browser; no wallet needed to explore)

**Demo video (4 min):** https://youtu.be/Xdx2J-nRijA

**Source:** https://github.com/Khalid-000-ME/Icebreak

**Keeps a Blend lending pool safe when its collateral is a regulated real-world asset whose issuer can freeze, allowlist or claw it back.**

Tokenized bonds and funds on Stellar are usually issued with `AUTH_REQUIRED`, `AUTH_REVOCABLE` and `CLAWBACK_ENABLED`. Blend assumes collateral can always move and is always where its books say it is. An issuer's powers break both assumptions:

- When the issuer **freezes** the pool's balance, the collateral can't move. Borrowing against it continues, and liquidations can't deliver it.
- When the issuer **claws back** collateral from the pool, Blend's books still count tokens the pool no longer holds.
- If the issuer stops publishing **NAV**, Blend keeps valuing loans at the last NAV for up to 24 hours.

RWA Guard is the admin of the Blend pool. It watches the asset's real on-chain state and moves the pool's status to match, and it gives liquidators a route that respects the issuer's allowlist.

**Who it's for:**
- Lenders and pool curators who want to accept tokenized RWAs as collateral on Blend.
- RWA issuers who need a DeFi venue that respects their compliance controls.

![The live Dashboard seconds after the issuer froze DELI26: pool frozen, asset frozen by the issuer, risk 100/100](docs/images/dashboard-frozen.jpg)

## Demo video

[![RWA Guard demo video: a live issuer freeze, the watcher's reaction and the proof on the block explorer](https://img.youtube.com/vi/Xdx2J-nRijA/maxresdefault.jpg)](https://youtu.be/Xdx2J-nRijA)

The video walks through the problem, how the guard works, and a live run on testnet: the issuer freezes DELI26, the watcher freezes the pool in the next ledger, a loan is refused, the issuer unfreezes and the pool reopens, then each transaction is shown on stellar.expert.

## Proof at a glance

Every row is a real Stellar testnet transaction; click through to stellar.expert. The full tables, with every step, are under [Testnet deployment](#testnet-deployment).

| What happened | Transaction | Result |
|---|---|---|
| Issuer froze the pool's DELI26 (Dec 23, 07:08 UTC) | [`7d33c3bc…`](https://stellar.expert/explorer/testnet/tx/7d33c3bc2705144057715d821c78a55558614fccfe5426e68d347973a89fe2a9) | |
| Watcher's `guard.sync`, next ledger, nobody else involved | [`366b0b03…`](https://stellar.expert/explorer/testnet/tx/366b0b038ba2354330c7d7099857388f92869dc77566498874babd19510a19b5) | pool active → **frozen** in 5 s |
| Issuer unfroze | [`45dff5ca…`](https://stellar.expert/explorer/testnet/tx/45dff5cac320827a07b8e04e181a3919744d5bb10079b34f88b25711518367b5) | |
| Watcher's `guard.sync` | [`1adeab47…`](https://stellar.expert/explorer/testnet/tx/1adeab4767758e222fc698e3c4e9985b0d9be6cd971c439f892287c07a500286) | pool frozen → **active** in 5 s |
| Issuer clawed 100 DELI26 out of the pool (Dec 21) | [`f3d70ffb…`](https://stellar.expert/explorer/testnet/tx/f3d70ffb2c10fa122e31af9884a74cbca5352a15e12bae6193cffa8f8de19d7e) | |
| Watcher's `guard.sync` | [`7ec2a75f…`](https://stellar.expert/explorer/testnet/tx/7ec2a75f7caf4072c88edac567f6a96751117abe9b768920817212aa16bf55b3) | shortfall found, pool **frozen** in 10 s |
| While frozen, a loan inside the borrower's limit | (checked against Blend, not sent) | refused: `InvalidPoolStatus` (#1206) |
| DEMO26 issuer cut the NAV to 0.50; `guard.start_liquidation` | [`5e8e0530…`](https://stellar.expert/explorer/testnet/tx/5e8e05300f896bd8f0025ff778f0c85411f09d729c2acfd982dbf1dcfa1d651a) | Blend auction opened |
| An account the issuer never authorized tried to fill | (refused before sending) | refused: `NotAuthorizedByIssuer` (#2) |
| The issuer-authorized liquidator filled | [`97cfca4b…`](https://stellar.expert/explorer/testnet/tx/97cfca4b7a3493e9b12aad0d314e672fa36689b18ef230a5d308ef2d9d0cc76d) | debt repaid, **200 DEMO26** to the approved buyer |
| Three-oracle price_guard deployed (Dec 23) | [`e6420a9c…`](https://stellar.expert/explorer/testnet/tx/e6420a9c9dc651bb4dab7fb5d9c58723b307d0ecaa4280fc08cac193114b83da) | Reflector + RedStone + Chainlink |
| Both pools' oracles switched to it | [`3b7f2a51…`](https://stellar.expert/explorer/testnet/tx/3b7f2a51625cecc1d215f2787abb23320239908c6be0983dab60334c8c9ea35d), [`b7ec8039…`](https://stellar.expert/explorer/testnet/tx/b7ec80393ced8e02fda274dc69766c07aa4d63bc794216954a43e2d215efad09) | USDC priced at 0.9997 |
| A new user's lend → borrow → repay from the web app's code (Dec 21) | [`f9257cca…`](https://stellar.expert/explorer/testnet/tx/f9257cca621f5f29522bd038407621390d0109b66781ba14eecb40b6f37c9ed5), [`86f65456…`](https://stellar.expert/explorer/testnet/tx/86f65456873bf0216b125ee0089dc50f54f0fca4987f7d4f41a23081dd2dffb0), [`4d3eeff2…`](https://stellar.expert/explorer/testnet/tx/4d3eeff26b8767d3dd7835354396e37f0e5b2b4b75fa52ef9729123ca70fb2a9) | all succeeded |

Don't take the table's word for it: the [Verify page](https://icebreakapp.vercel.app/verify.html) and `npm run verify` re-check 33 claims against the chain, including the wasm each contract runs.

![Verify page: 33 of 33 claims verified against Stellar testnet, 0 failed](docs/images/verify-33-of-33.jpg)

## Screenshots

All taken from the live app at https://icebreakapp.vercel.app, which reads testnet directly.

| Overview: live figures from both markets | Dashboard: pool status, risk score, the borrower's loan |
|---|---|
| ![Overview page with live NAV, risk score and USDC supplied](docs/images/home-live.jpg) | ![DELI26 dashboard: pool active, risk 65/100, fully backed, borrower health 1.056](docs/images/dashboard-live.jpg) |

More from the Dec 23 run (the dashboard while frozen, the Activity page and the watcher's transaction on stellar.expert) is under [Latest watcher run](#latest-watcher-run-2026-12-23-07080709-utc).

## Quick start (2 minutes, no keys)

The contracts are already live on Stellar testnet. To see and check them you need only Node 22.12 or later:

```bash
git clone https://github.com/Khalid-000-ME/Icebreak && cd Icebreak
npm run setup     # installs the web app and watcher dependencies (run it first: verify uses them)
npm run verify    # re-checks every on-chain claim below from your terminal: 33 checks, read-only
npm run demo      # starts the web app at http://localhost:5173 (Overview, Lend & borrow, Verify, Dashboard, Activity)
npm run watch     # optional: run your own watcher; it funds a fresh testnet account from Friendbot
```

No environment variables or secrets are needed for these, and they work the same on Windows, macOS and Linux. To deploy your own full copy instead, see [How to run](#how-to-run).

## What's finished, and what isn't

| Finished and live on testnet | Not finished, or out of scope |
|---|---|
| Guard contract as Blend pool admin: freeze, clawback, stale-NAV and risk rules | Mainnet. This is testnet only and **unaudited** |
| NAV oracle: issuer NAV; USDC from price_guard, the median of Reflector, RedStone and Chainlink (at least two fresh, all within 2%) | Pyth as a fourth USDC source (on Stellar it is pull-based: someone must first submit signed price updates on-chain, so it needs its own relayer) |
| Two markets on Blend v2's unchanged code, with their own backstops | Blend's official testnet deployment (the backstop threshold can't be met from its faucet, so this is our own instance) |
| Live runs: freeze, clawback, watcher reaction, liquidation | A hosted, always-on watcher (it runs on the author's machine; anyone can start one with `npm run watch`) |
| Watcher, keeper, Verify page, `npm run verify`, 33 contract tests (the guard's run against Blend's wasm) | Issuer approval from the web: the issuer approves with `issuer.sh approve`, so their key never touches a website |
| **Lend & borrow page with a Stellar wallet** (Varial, xBull, LOBSTR, Albedo, Hana, Rabet via Stellar Wallets Kit): fund, swap XLM for USDC, lend, request approval, borrow, repay; every step pre-checked by Blend; `npm run e2e` runs the same journey | Test USDC from Blend's faucet in the browser (it blocks cross-site calls), so the page swaps test XLM on the Stellar DEX instead |
| Live supply and borrow rates (Blend v2's rate curve on each reserve's on-chain settings), a loan calculator with the liquidation NAV, and an Issuer desk listing every holder | A rate history chart: Blend keeps only the current rate on-chain |
| Activity: a step-by-step replay of the freeze run, and the watcher's recent reactions read from Horizon | |

Nothing in the product is mocked. DEMO26 is a real testnet asset, but a test bond and not a real business; it exists so a liquidation could run without moving DELI26's price.

## Use it as a lender or borrower

Open **Lend & borrow** in the web app (`npm run demo`, then `account.html`) with a Stellar wallet through [Stellar Wallets Kit](https://stellarwalletskit.dev): Varial (formerly Freighter), xBull, LOBSTR, Albedo, Hana or Rabet (MetaMask's Stellar support signs for mainnet only, so it can't be used on this testnet app), set to **Testnet**:

1. **Connect a wallet.** *Connect a wallet* opens a picker with every supported wallet (install links for the ones you don't have). The site never sees your key; the wallet shows and signs each transaction.
2. **Get test money.** *Fund with Friendbot* gives 10,000 test XLM. *Swap for USDC* trades some for Blend's test USDC on the Stellar DEX, with a live quote first.
3. **Lend.** Type an amount: Blend runs it as a pre-flight check while you type ("✓ Blend would accept…" or the reason it wouldn't). Then *Lend*, *Withdraw* or *Withdraw all*.
4. **Borrow.** The bond is regulated, so *Request approval* first. That adds a trustline the issuer hasn't authorized yet, and it appears in the page's **Issuer desk**. The issuer approves it with their own key:
   `bash scripts/issuer.sh DELI26 approve <your G… address> [tokens]`. Then post the bond as collateral, borrow, and repay. Your loan's health and limit update live.
5. **Know the cost.** Each card shows the rate now: what lenders earn and what borrowers pay a year, from Blend's own rate curve. The Borrow card also shows the NAV at which your loan could be liquidated. The Dashboard's loan calculator works the same numbers out before you sign anything.
6. **Stay informed.** A banner says in plain words whether the pool is open, on ice or frozen, and why. Turn on browser alerts to be told when RWA Guard pauses the pool.

Refusals are explained before the wallet ever opens: an unsafe loan, a paused pool, a missing price or too little liquidity each get one sentence, taken from Blend's own error codes.

`npm run e2e` (with the project's issuer keys) runs the same journey as a brand-new user on DEMO26, using the page's own code (`web/src/lib/userflow.ts`) with a throwaway key in place of a wallet. Its last run (2026-12-21, 18:11 UTC, [log](deployments/runs/user-journey-run.txt)):

| Step | Transaction |
|---|---|
| Bought USDC on the Stellar DEX | [`797ae908…`](https://stellar.expert/explorer/testnet/tx/797ae908de46382f467c69137ddc4be1a27e6fadf92cae38a958e45a2a9f4fba) |
| Lent 5 USDC to the pool | [`f9257cca…`](https://stellar.expert/explorer/testnet/tx/f9257cca621f5f29522bd038407621390d0109b66781ba14eecb40b6f37c9ed5) |
| Withdrew 2 USDC | [`bd3f7d13…`](https://stellar.expert/explorer/testnet/tx/bd3f7d13f77aab224c1587920c078d44bf20291b267cf5a18f5cd3e6d07d670e) |
| Requested approval: DEMO26 trustline | [`f13dbc48…`](https://stellar.expert/explorer/testnet/tx/f13dbc4820c270350b73dfa305730c179213bd0f2a63f750129a090d074ff6df) |
| Posted 100 DEMO26 and borrowed 3 USDC | [`86f65456…`](https://stellar.expert/explorer/testnet/tx/86f65456873bf0216b125ee0089dc50f54f0fca4987f7d4f41a23081dd2dffb0) |
| Repaid the loan in full | [`4d3eeff2…`](https://stellar.expert/explorer/testnet/tx/4d3eeff26b8767d3dd7835354396e37f0e5b2b4b75fa52ef9729123ca70fb2a9) |
| Took back 100 DEMO26 | [`addaab93…`](https://stellar.expert/explorer/testnet/tx/addaab93822598fdf27818769c95ea89aad9409f57258e591db8c04a365ec965) |

The run also confirmed:
- the issuer's pending list showed the new user before approval;
- Blend refused a loan 20% over the limit, with the plain-English reason;
- the account ended with no debt and no collateral.

## Use cases

Regulated assets keep issuer powers because the law requires them. Their holders still want cash without selling.

| Asset | Who borrows | Why the issuer may act | What RWA Guard protects |
|---|---|---|---|
| **Small-business bonds** (live: DELI26) | Bondholders who want cash before maturity | Court order, fraud, holder fails KYC | Lenders stop lending the moment the bond is frozen |
| **Tokenized funds and treasuries** | Fund holders who need short-term stablecoins | KYC or sanctions freeze | No new loans against frozen shares |
| **Invoices and trade finance** | Suppliers waiting to be paid | Disputed or fraudulent invoice clawed back | The shortfall is caught and the pool frozen |
| **Real estate and private credit** | Investors in restricted notes | Transfer limited to approved investors | Defaulted collateral goes only to approved liquidators |

**The DELI26 story** (every step is a real testnet transaction, listed under [Testnet deployment](#testnet-deployment)):
1. Corner Deli LLC issues 100,000 DELI26 at $1.00. (Corner Deli is a sample issuer made up for this project, not a real company; DELI26 is a real testnet token whose issuer key we hold.)
2. A holder borrows 450 USDC against 1,000 DELI26.
3. Say a court order makes the deli freeze the pool's DELI26. The guard freezes the pool within seconds, and new loans are refused.
4. When the freeze lifts, the pool reopens by itself.
5. If a loan defaults (shown on the DEMO26 test bond), only an issuer-approved liquidator receives the collateral.

## The asset

| | |
|---|---|
| Asset | **DELI26**: Corner Deli LLC revenue bond |
| NAV | 1.00 USD per token, published on-chain with the issuer's key. Corner Deli is a sample issuer and this project holds its key, so the keeper republishes the same NAV every 12 hours |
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
      +--USDC--> price_guard              | submit                 | sync (keeper, anyone)
                   |                lender / borrower / liquidator
                   +--> Reflector, RedStone, Chainlink (median; two fresh, all within 2%)
```

**[contracts/nav_oracle](contracts/nav_oracle/src/lib.rs)** is the pool's single SEP-40 price feed:
- **DELI26:** the issuer's NAV, stored with its timestamp, plus the bond terms.
- **USDC:** read live from **[contracts/price_guard](contracts/price_guard/src/lib.rs)** ([`CBAK37MB…`](https://stellar.expert/explorer/testnet/contract/CBAK37MBIJAMHBNMM7DTHK45GLQWLJPRLFZPGN4CXDTTXGKPKMUZUY7I)), rescaled from 14 to 7 decimals.

**price_guard** stops one oracle from setting the price of the loans by itself. It reads three independent feeds and returns the median of the fresh ones:
- **Reflector** (CEX/DEX aggregate, 14 decimals);
- **RedStone** ([`CBIHT4HV…`](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3), push feed, 8 decimals, millisecond timestamps);
- **Chainlink** Data Feeds ([`CBUF6IAD…`](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4), USDC/USD feed `01a80ff2…`, read with `latest_round` at 18 decimals).

It returns **no price** if:
- fewer than two feeds can be read and are under 24 hours old (the same limit Blend applies), or
- any fresh feed is more than 2% from the median.

So one feed can stop updating without pausing the pools, and one feed can't set the price alone under this configuration. A fresh feed that disagrees with the median pauses pricing rather than being outvoted: a disagreement means something is wrong, and the guard fails closed. With no USDC price, Blend refuses new borrowing and liquidations instead of acting on an unconfirmed feed. The timestamp it returns is the older feed's, so freshness is never overstated. The feed list and limits are changed with an admin-only `set_config`.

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

A frozen asset or any shortfall sets the score to 100. DELI26 scores **65** right after a NAV update and up to about **72** before the 12-hour keeper republishes it (the NAV-age part grows with time), since it has every issuer power and no secondary market. On its own the score only crosses the on-ice threshold (90) when the NAV is stale; a frozen asset or a shortfall sets it to 100 and freezes the pool. Below that it is information for lenders and curators. It does **not** change Blend's collateral factor, because Blend time-locks that change for a week.

The **keeper** ([scripts/keeper.sh](scripts/keeper.sh)) runs at least daily:
1. Reads the issuer's flags from Horizon and attests them on-chain. Contracts can't read classic account flags.
2. Republishes the issuer's NAV.
3. Calls `sync`.

The **watcher** ([watcher/watcher.mjs](watcher/watcher.mjs)) closes the gap between keeper runs. Every 5 seconds it reads each market's asset and oracle events. When an issuer freezes, claws back, mints into the pool or publishes a NAV, it calls that market's `sync` with a key that has no special role. Measured on testnet over 4 status changes, the pool switches 5–10 s (one to two ledgers) after the issuer acts. Separately, every 60 s it re-checks each guard and syncs if the status has drifted, which covers changes with no event, such as a NAV going stale.

## Blend

The pool runs on **Blend v2's own contracts** (v2 as installed on testnet when this was built; Blend has since shipped v2.1, which this project hasn't moved to): the pool, backstop, pool factory and emitter wasm installed on testnet, deployed from their hashes (see [wasm/SHA256SUMS](wasm/SHA256SUMS)), plus Blend's comet LP.

A new Blend pool only lends once its backstop holds roughly 160k BLND of LP. Blend's testnet faucet gives 5,000 BLND once per account, so this project deploys **its own instance** of the Blend protocol from those unchanged wasm files, with its own testnet BLND in the backstop. Blend's testnet USDC (from Blend's faucet) is the lending asset.

## Testnet deployment

Two guarded markets run on one self-deployed Blend instance. Each has its own asset, issuer, NAV oracle, Blend pool, backstop deposit and guard:

- **DELI26**, the Corner Deli LLC revenue bond. NAV 1.00. Corner Deli is a **sample issuer, not a real company**; the project holds its issuer key.
- **DEMO26**, a demo test bond, **not a real business**. It exists so a liquidation can run live, by lowering its NAV, without touching DELI26.

Shared IDs are in [deployments/testnet.json](deployments/testnet.json), per-market IDs in [deployments/markets/](deployments/markets/).

| Contract | DELI26 | DEMO26 |
|---|---|---|
| Guard (pool admin) | [`CDLBFDKL…`](https://stellar.expert/explorer/testnet/contract/CDLBFDKLUGI2TDGSNQFL2VTXSFY6KIC7AZQOVHVA3OBYFQIX6TLF7RFZ) | [`CBRNVQ5Q…`](https://stellar.expert/explorer/testnet/contract/CBRNVQ5QMX3FSK5TEP3BTCPLG3H76RFEWHSRAGOU3AYYEVPH7XOK3HPM) |
| Blend pool | [`CDT4CNVT…`](https://stellar.expert/explorer/testnet/contract/CDT4CNVTAHDYPZF277ZIUSNKNXQGCOYVDAX6KFOWCORADLQPP3W3JVCH) | [`CAHZBQ3J…`](https://stellar.expert/explorer/testnet/contract/CAHZBQ3JZQKTBLRTCNVDYZLQTZNSMVR6CYGTUMWVVSJLTHHIZJ7ZXW4S) |
| nav_oracle | [`CA3K4KFM…`](https://stellar.expert/explorer/testnet/contract/CA3K4KFMVNLXSOXOBJ65JI5F45PXDGHAHSRLO3M3KXDN63IDKHMQMVOY) | [`CDOXWTWV…`](https://stellar.expert/explorer/testnet/contract/CDOXWTWV3JXEONYLUM5POCAIGLGCWO3IRCXOT3CN6TTVQLTVIYA23DL2) |
| Asset (SAC) | [`CBV3OHND…`](https://stellar.expert/explorer/testnet/contract/CBV3OHNDRIH37B7MBLOSHUIWTCJWCL7MMNRJNDQNFBNU4K4VGUWQQXMZ) | [`CCLNJ277…`](https://stellar.expert/explorer/testnet/contract/CCLNJ277FS5URNIF4NBGJMLMCJYJ6TVBHNHXSL2GJ3B35YXCVWU34DVF) |
| Issuer | [`GAZKHA6Q…`](https://stellar.expert/explorer/testnet/account/GAZKHA6Q526ZVA5F4OWCD76XL733RNWYXQXRXHF4NOYAALIZPM7RLL2N) | [`GB4AKNCE…`](https://stellar.expert/explorer/testnet/account/GB4AKNCEET5PWQFJXT4BC4RIKOC56JZ673TTW6DNIOB6KOGZW3O2FLMJ) |

Shared: Blend backstop [`CAUPBIBO…`](https://stellar.expert/explorer/testnet/contract/CAUPBIBOXENC2GJSTETSMBODZEGL6OGE2IURKVT7LXPTUT7SVUM6OEFV), pool factory [`CAJAQARY…`](https://stellar.expert/explorer/testnet/contract/CAJAQARY7V6UP5HTNLVPHHGJH3ZFPASSXJQWZF772GPQLJFETBLLLMDB), USDC price_guard [`CBAK37MB…`](https://stellar.expert/explorer/testnet/contract/CBAK37MBIJAMHBNMM7DTHK45GLQWLJPRLFZPGN4CXDTTXGKPKMUZUY7I) (its first, two-feed version [`CAVTIBTP…`](https://stellar.expert/explorer/testnet/contract/CAVTIBTPWZCLWQGYZGA4WZAMAC7K67DSWYQKZVE7PLB5QFSW4TUYC4VS) is kept as `previous_price_guard`; switch-over log: [deployments/runs/price-guard-v2.txt](deployments/runs/price-guard-v2.txt)), Chainlink [`CBUF6IAD…`](https://stellar.expert/explorer/testnet/contract/CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4), Reflector [`CCYOZJCO…`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63), RedStone [`CBIHT4HV…`](https://stellar.expert/explorer/testnet/contract/CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3).

### Latest watcher run (2026-12-23, 07:08–07:09 UTC)

The run in the demo video, recorded from the live app. Both issuer actions were sent with `--no-sync`; only the watcher called the guard, each time in the very next ledger.

| Issuer action | Issuer tx (ledger) | Watcher's `guard.sync` (ledger) | Pool status | Reaction |
|---|---|---|---|---|
| Freeze the pool's DELI26 | [`7d33c3bc…`](https://stellar.expert/explorer/testnet/tx/7d33c3bc2705144057715d821c78a55558614fccfe5426e68d347973a89fe2a9) (6397207) | [`366b0b03…`](https://stellar.expert/explorer/testnet/tx/366b0b038ba2354330c7d7099857388f92869dc77566498874babd19510a19b5) (6397208) | active → frozen | 5 s |
| *While frozen:* the Dashboard asks Blend whether the borrower could take 10 more USDC | (simulated, not sent) | | refused: the pool is paused | |
| Unfreeze | [`45dff5ca…`](https://stellar.expert/explorer/testnet/tx/45dff5cac320827a07b8e04e181a3919744d5bb10079b34f88b25711518367b5) (6397217) | [`1adeab47…`](https://stellar.expert/explorer/testnet/tx/1adeab4767758e222fc698e3c4e9985b0d9be6cd971c439f892287c07a500286) (6397218) | frozen → active | 5 s |
| *After:* the same 10 USDC check | (simulated, not sent) | | Blend would accept | |

The watcher's sync transaction on stellar.expert, with the guard's own answer (`"frozen": true`, `"score": 100`, `"status_before": 0`, `"status_after": 4`):

![The watcher's guard.sync transaction on stellar.expert](docs/images/explorer-watcher-sync.jpg)

The Activity page lists both reactions, read from Horizon:

![Activity page: the watcher's reactions, newest first](docs/images/activity-reactions.jpg)

### Watcher run on the current guards (2026-12-21, 20:46–20:48 UTC)

Every issuer action was sent with `--no-sync`, so nobody but the watcher called the guard. The guard is the current DELI26 guard [`CDLBFDKL…`](https://stellar.expert/explorer/testnet/contract/CDLBFDKLUGI2TDGSNQFL2VTXSFY6KIC7AZQOVHVA3OBYFQIX6TLF7RFZ).

| Issuer action | Issuer tx | Watcher's `guard.sync` | Pool status | Reaction |
|---|---|---|---|---|
| Freeze the pool's DELI26 | [`1712c109…`](https://stellar.expert/explorer/testnet/tx/1712c10951bd6b2e928db9b1d39bd4a5f50000a2475daf12a60b8130434b7c1f) | [`4238328b…`](https://stellar.expert/explorer/testnet/tx/4238328b49d3bed75834a8097f2b80d7695db46846d5ecdb6f955da326882797) | active → frozen | 5 s |
| *While frozen:* the borrower asks to borrow 1 USDC | (simulated, not sent) | | refused: Blend `InvalidPoolStatus` (#1206) | |
| Unfreeze | [`0da9f4db…`](https://stellar.expert/explorer/testnet/tx/0da9f4dbf15ccd401b8d7cb8503be1d3a2f971fc027829264de5ffe178bbe5c9) | [`e434549b…`](https://stellar.expert/explorer/testnet/tx/e434549b7506cac3540a73833c25c0c0b93008012d167344508b9389dfc2ecf1) | frozen → active | 10 s |
| Claw back 100 DELI26 from the pool | [`f3d70ffb…`](https://stellar.expert/explorer/testnet/tx/f3d70ffb2c10fa122e31af9884a74cbca5352a15e12bae6193cffa8f8de19d7e) | [`7ec2a75f…`](https://stellar.expert/explorer/testnet/tx/7ec2a75f7caf4072c88edac567f6a96751117abe9b768920817212aa16bf55b3) | active → frozen (shortfall) | 10 s |
| Mint the 100 DELI26 back | [`c9fcf86a…`](https://stellar.expert/explorer/testnet/tx/c9fcf86a8e734691192681b0530556253b0738e30b733b0f123672ec6ea60c75) | [`565c1b22…`](https://stellar.expert/explorer/testnet/tx/565c1b22ff9daa097ca78efb467104a8feea1d3ea620a72512861fe14ca023a1) | frozen → active | 10 s |

Reaction is the time from the issuer's ledger to the watcher's sync ledger (5 s ledgers), from [deployments/runs/watcher-log.jsonl](deployments/runs/watcher-log.jsonl).

### Liquidation run on the current DEMO26 guard (2026-12-21, 20:48–21:07 UTC)

`scripts/liquidation_demo.sh` on the current guard [`CBRNVQ5Q…`](https://stellar.expert/explorer/testnet/contract/CBRNVQ5QMX3FSK5TEP3BTCPLG3H76RFEWHSRAGOU3AYYEVPH7XOK3HPM); full output in [deployments/runs/liquidation-run.txt](deployments/runs/liquidation-run.txt). The network dropped during the auction's wait, so the run was finished with `--resume`, which continues the same open auction.

| Step | Transaction |
|---|---|
| Borrower posts 200 DEMO26 (limit 95 USDC) and borrows 90 USDC | [`2adf54a1…`](https://stellar.expert/explorer/testnet/tx/2adf54a16faf3f05a26529ce0ae67ba037178907616a85e6c771392412fbb0a6) |
| DEMO26 issuer publishes NAV 0.50: limit falls to about 47.5 USDC | [`3db0f7d2…`](https://stellar.expert/explorer/testnet/tx/3db0f7d2b767a12407550589a0d12195bcc03e678798ea4da42bdd659546d9d6) |
| `guard.start_liquidation` opens Blend's auction | [`5e8e0530…`](https://stellar.expert/explorer/testnet/tx/5e8e05300f896bd8f0025ff778f0c85411f09d729c2acfd982dbf1dcfa1d651a) |
| 200 ledgers later, an account with no trustline that the issuer never authorized tries to fill | refused: `NotAuthorizedByIssuer` (#2), the case the guard upgrade fixed |
| Issuer-authorized liquidator fills: repays the debt, receives all 200 DEMO26 (its balance 200 → 400) | [`97cfca4b…`](https://stellar.expert/explorer/testnet/tx/97cfca4b7a3493e9b12aad0d314e672fa36689b18ef230a5d308ef2d9d0cc76d) |
| Borrower position after | empty |
| DEMO26 NAV set back to 1.00 | [`0a6e9f4f…`](https://stellar.expert/explorer/testnet/tx/0a6e9f4f03e43b7b3e6dd06d78692555f28bb4f8919e0aa73c27fdd30c25139d) |

> **Guard version.** The three runs below are the original runs. They used the first guard version: DELI26 [`CA4ZENWS…`](https://stellar.expert/explorer/testnet/contract/CA4ZENWSAFACLTNCVBLVKX6R6RFPIREYFBSCWG4GHFBQX3IIN3OMUEJ4) and DEMO26 [`CCIDSJ23…`](https://stellar.expert/explorer/testnet/contract/CCIDSJ23KDRRB3LCWB4XYN5GBYFFF2KRZ63PT2MJ3NV6C54NMCEOEDT3). The liquidation run found a bug (see the note under it), so at 10:17 UTC both guards were replaced by the current ones. The replacement changed only how a liquidator without a trustline is refused; freeze, clawback and NAV handling are the same code. Both old addresses are kept in `deployments/markets/*.json` as `previous_guards`.

### Issuer-powers run on DELI26 (2026-12-21, 09:57–09:59 UTC)

`scripts/demo.sh DELI26`, full output in [deployments/runs/demo-run.txt](deployments/runs/demo-run.txt). The watcher was running, so each status change was made by whichever `sync` landed first: the script's own call or the watcher's.

| Step | Transaction |
|---|---|
| Borrower posts 1,000 DELI26 and borrows 400 USDC | [`ed6529cb…`](https://stellar.expert/explorer/testnet/tx/ed6529cb32bc4c0dcd1a9ee9ecdbfd36540f82969de83c7bba0fd14458a0127a) |
| Issuer freezes the pool's DELI26 | [`c935f3be…`](https://stellar.expert/explorer/testnet/tx/c935f3be9c66e138fa9bce269fd06b25ca7d1553dc8420095a5ccbf3a30d8bc2) |
| `sync`: frozen, pool status 0 → 4 | [`af37969e…`](https://stellar.expert/explorer/testnet/tx/af37969e682e2b5ad3c15be294d9b4f6a1f522917655526981870c93bd0e4952) |
| Borrower borrows 50 USDC within its limit | refused: Blend `InvalidPoolStatus` (#1206) |
| Issuer unfreezes | [`254876c4…`](https://stellar.expert/explorer/testnet/tx/254876c43844519e6f69699394aa607ad7a5e9636dbfa49fc0acf52e44288206) |
| Watcher's `sync`: pool status 4 → 0 | [`fd84852e…`](https://stellar.expert/explorer/testnet/tx/fd84852e9ed9b51568a6765a19909ab7de0ecb4ace1763a6dfb823a3dbb4dace) |
| Same 50 USDC borrow succeeds | [`8ac0fb23…`](https://stellar.expert/explorer/testnet/tx/8ac0fb23f372aadf90a6fcedca87f403c1c634de789536ed0cbbd71076ac50ea) |
| Issuer claws 100 DELI26 out of the pool | [`474b5630…`](https://stellar.expert/explorer/testnet/tx/474b563067c786706129d2480ea713e9303c39f52c6c627f6264bc138bfdbc5f) |
| Watcher's `sync`: shortfall 100 DELI26, status 0 → 4 | [`09d7c137…`](https://stellar.expert/explorer/testnet/tx/09d7c1379abab3638fc1e1ecafff014065ad54893f370a7e80b9d5816375f649) |
| Issuer restores 100 DELI26 to the pool | [`b60f1f0a…`](https://stellar.expert/explorer/testnet/tx/b60f1f0acf2d9aced13c72108bf78137feaa6a90323f38428c6b76fa0e3d74b1) |
| `sync`: shortfall cleared, status 4 → 0 | [`d8e69f2d…`](https://stellar.expert/explorer/testnet/tx/d8e69f2dbd82355f42856d4d1438d17cc1b6b40e621b083720b40c07bbd4fa74) |

### Watcher run, no manual sync (2026-12-21, 09:53–09:54 UTC)

`issuer.sh DELI26 freeze --no-sync`, then `unfreeze --no-sync`. Nobody called `sync`; the watcher did, one ledger later. Every reaction is logged in [deployments/runs/watcher-log.jsonl](deployments/runs/watcher-log.jsonl).

| Issuer action | Watcher's `sync` | Pool status | Reaction |
|---|---|---|---|
| Freeze [`26f307a4…`](https://stellar.expert/explorer/testnet/tx/26f307a437d1ea2d110aadb58fd3a0dcca691d885dc57b5c7ab9f83e63b8d834) | [`34913af3…`](https://stellar.expert/explorer/testnet/tx/34913af38bc461a3b86ad966c22ea966985c5f48040787b9385cb77c7c64c484) | 0 → 4 | 5 s (1 ledger) |
| Unfreeze [`af5863fa…`](https://stellar.expert/explorer/testnet/tx/af5863fa3c058bdc585f6f19c64525dc30b00556fc6c32b6ff3c897219b5feea) | [`b332720e…`](https://stellar.expert/explorer/testnet/tx/b332720e84047f1177b420f3d6493ff6df92f358552fd7ef6c8b233fdeb5962c) | 4 → 0 | 5 s (1 ledger) |

### Liquidation run on DEMO26 (2026-12-21, 09:55–10:12 UTC)

`scripts/liquidation_demo.sh`, full output in [deployments/runs/liquidation-run-v1.txt](deployments/runs/liquidation-run-v1.txt).

| Step | Transaction |
|---|---|
| Borrower posts 200 DEMO26 (limit 100 USDC) and borrows 90 USDC | [`88fb52d1…`](https://stellar.expert/explorer/testnet/tx/88fb52d14a68b26538700995db2b110c43a1947e8c72601394a5412fdb9e21c8) |
| DEMO26 issuer publishes NAV 0.50: limit falls to 50 USDC | [`f92eae76…`](https://stellar.expert/explorer/testnet/tx/f92eae76ee0ffae5027553f7a00cddd9cb5abf8c395d80c2203990de136d43dc) |
| `guard.start_liquidation` opens Blend's auction | [`da23d8a2…`](https://stellar.expert/explorer/testnet/tx/da23d8a23ba68b35268ecd008e13069c98421318a1fad14b7fd9b4981a4d7987) |
| 200 ledgers later, an account the issuer never authorized tries to fill | refused: `NotAuthorizedByIssuer` (#2)* |
| Issuer-authorized liquidator fills: repays the debt, receives all 200 DEMO26 | [`d8604478…`](https://stellar.expert/explorer/testnet/tx/d8604478e5fadf864b9e158033f809963afc6113a2e6f9aa1d679be0ae23f965) |
| Borrower position after | empty |

\* This run found a bug. An account with **no trustline** made the asset contract trap (`#13`) before the guard could answer, so the fill was refused for the wrong reason. The guard now treats that case as unauthorized; there's a regression test. Both live guards were upgraded with [scripts/replace_guard.sh](scripts/replace_guard.sh), a pool-admin handover from the old guard to the new one, with pools and positions untouched. The same attempt on the new guard returns `#2`.

## Repository layout

```
rwaguard/
├── contracts/            Soroban contracts (Rust), with tests against Blend's real wasm
│   ├── guard/            the Blend pool's admin: sets pool status from the issuer's on-chain state
│   ├── nav_oracle/       SEP-40 price feed: issuer NAV for the bond, price_guard for USDC
│   └── price_guard/      USDC price: median of Reflector, RedStone and Chainlink, refuses stale or diverging feeds
├── wasm/                 Blend v2 and comet wasm exactly as installed on testnet, with SHA256SUMS
├── scripts/              deploy and operate on testnet (bash + Stellar CLI)
│   └── markets/          one parameter file per market (DELI26, DEMO26)
├── watcher/              Node service: calls guard.sync seconds after an issuer acts
├── web/                  the web app (Vite + TypeScript), one HTML page per screen
│   ├── src/pages/        Overview, Dashboard, Activity, How it works, Verify, Lend & borrow
│   ├── src/lib/          chain reads, user transactions, wallets, live checks
│   └── scripts/          `npm run verify` (33 on-chain checks) and `npm run e2e` (user journey)
├── docs/images/          banner and screenshots of the live app used in this README
├── deployments/          public contract IDs and the logs of every live run (no secrets)
│   ├── testnet.json      shared contracts (Blend, USDC, oracles, price_guard)
│   ├── markets/          each market's guard, pool, oracle, asset and accounts
│   └── runs/             deploy log, issuer-powers run, watcher log, liquidation runs, user journey
├── .github/workflows/    CI: contract tests, wasm and web builds, live on-chain checks
├── AGENTS.md             setup and commands for contributors and agents
└── vercel.json           build settings for the live app
```

All deployment evidence is in [deployments/runs/](deployments/runs/), starting with the [deploy log](deployments/runs/deploy-log.txt) (every deployment transaction).

## How to run

Requirements: Rust with the `wasm32v1-none` target (`rustup target add wasm32v1-none`), [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.x (`cargo install --locked stellar-cli@30.1.0`, or a release binary), Node 22.12+, `bash`, `curl` and `openssl`. On Windows, run the `scripts/*.sh` commands from Git Bash or WSL. Built and tested with soroban-sdk 30.1.0, Stellar CLI 30.1.0, @stellar/stellar-sdk 17.5.0 and @stellar-wallets-kit/kit 3.0.0-beta.1, on Protocol 30 "Bell" (Stellar's versions page lists CLI 30.0.1, Rust SDK 30.0.0 and JS SDK 17.4.0; the 30.x patch releases used here target the same protocol). You don't need any secrets. The scripts create and fund their own testnet keys in `~/.config/rwaguard` (set `RWAGUARD_CONFIG` to change it).

```bash
cargo test                          # guard tests run against Blend's real v2 wasm
bash scripts/deploy.sh              # Blend instance + every market in scripts/markets/; REWRITES deployments/ (git checkout deployments/ undoes it)
bash scripts/watcher.sh             # real-time watcher: syncs a guard seconds after an issuer action
bash scripts/demo.sh DELI26         # issuer-powers run
bash scripts/liquidation_demo.sh    # liquidation run (DEMO26, ~20 min); --resume finishes an open auction
```

Operations, once `deploy.sh` has run:

```bash
bash scripts/keeper.sh [CODE]                         # attest flags, republish NAV, sync: at least daily
bash scripts/issuer.sh <CODE> freeze|unfreeze|clawback <amt>|restore <amt>|nav <price> [--no-sync]
bash scripts/issuer.sh <CODE> pending                 # investors waiting for approval
bash scripts/issuer.sh <CODE> approve <G...> [tokens]  # approve one, optionally allocating whole bonds
bash scripts/issuer.sh <CODE> freeze-holder <G...>    # freeze one investor's bonds (not the pool's)
bash scripts/issuer.sh <CODE> unfreeze-holder <G...>  # unfreeze them
bash scripts/liquidate.sh <CODE> start <borrower> [percent]
bash scripts/liquidate.sh <CODE> fill  <borrower> <max_repay>
bash scripts/add_market.sh <CODE>                     # new market from scripts/markets/<CODE>.sh
bash scripts/replace_guard.sh <CODE>                  # upgrade a market's guard in place
```

Blend rejects prices older than 24 hours, so a deployment needs `keeper.sh` at least once a day. Here it runs every 12 hours from Windows Task Scheduler. The watcher runs as a long-lived process; start it with `scripts/watcher.sh` on any always-on machine.

**Web app** (reads the live contracts from the browser; the Lend & borrow page signs with the user's own wallet through Stellar Wallets Kit):

```bash
cd web && npm install && npm run dev
```

Pages: **Overview**, **Verify** (re-checks every claim live from your browser: each pool's code hash against Blend's official wasm, guard admin, issuer flags, NAV freshness, status rules and the live-run transactions), **Dashboard** (per market: pool status, risk breakdown, the borrower's loan, prices, reserves), **Activity** (every issuer, keeper, watcher and guard event across both markets, with the guard's reaction time) and **How it works**. CI runs the tests, both builds and the read-only on-chain checks; Vercel builds and hosts the web app from [vercel.json](vercel.json).

## Status and limits

- **Unaudited.** For testnet use only.
- **Self-deployed Blend.** The Blend code is unchanged, but this deployment is ours, not Blend's official testnet deployment. The BLND in its backstop is our own testnet token.
- **The guard's liquidation route is not the only route.** Blend's `new_auction` and auction fill are permissionless, so anyone can start or fill a liquidation directly on the pool and skip the guard's checks. An account the issuer never authorized could then hold the seized collateral as a Blend position. It most likely can't withdraw it, since the Stellar Asset Contract checks authorization on every transfer, but it may be able to borrow against it. Closing that gap needs a hook in Blend itself.
- **The operator key is a trust point.** One testnet account is admin of the guards, the NAV oracles and price_guard: it can change a market's price sources (`set_source`), price_guard's feed list and quorum (`set_config`) and hand a pool to a new admin (`propose_pool_admin`), with no time delay. A production deployment should put these behind a multisig and a delay.
- **The keeper is a trust point.** It attests the issuer's flags. Freeze and clawback detection don't depend on it: both are read on-chain from the asset contract.
- **The watcher is a liveness aid, not a trust point.** `sync` is permissionless and reads only on-chain state, so anyone can run a watcher; if it stops, the keeper still syncs every 12 hours.
- **No exit market.** There's no Curve or AXIS route, because neither bond has a secondary market. Their liquidity score is 0, and it is stated honestly in the risk score.
- **Clawback response.** On a clawback the guard freezes the pool. Recovering the gap is left to the issuer and pool operator, either by returning tokens or through Blend's bad-debt process. The guard can't rewrite Blend positions.
- **USDC price needs two of three oracles.** If two feeds stop updating, or any fresh feed disagrees with the median by more than 2%, the pools stop pricing USDC: lending and liquidation pause until enough feeds agree again. That is the intended trade-off. The 24-hour age limit is set by the slowest feeds on testnet: RedStone pushes USDC only when the price moves, and Chainlink's testnet USDC/USD feed updates about once a day.
- **DEMO26 is a test asset.** Its NAV drop is a demonstration on a bond labelled as not a real business. DELI26's NAV has stayed at 1.00.
- **Storage rent is prepaid until Jan 16, 2027.** The contracts extend their own storage lifetime from 100,000 to 500,000 ledgers whenever it drops below 100,000. On Dec 22, 2026, testnet's rent price made that one extension cost about 14,000 XLM, above the 429 XLM fee cap on any transaction, so every call failed. [watcher/keepalive.mjs](watcher/keepalive.mjs) pays the rent from outside in transactions under the cap. It was run so that every entry the guards, oracles and price_guard touch stays above 100,000 ledgers until Jan 16, 2027, using 111 transactions and about 35,600 testnet XLM. To extend further: `PAYER_SECRET=S… node watcher/keepalive.mjs <ttl-ledgers>`, where the target is 100,000 + (date − now) / 5 s. A future version should extend in smaller steps.

## Credits

The revenue-bond collateral idea comes from the author's earlier project Tally, on Ethereum and Hedera. All code here is new for Stellar. This repository includes other projects' compiled contracts, unmodified, in `wasm/`: Blend v2 (MIT) and Comet, Blend's backstop LP pool (AGPL-3.0). Their notices and source links are in [wasm/THIRD_PARTY_NOTICES.md](wasm/THIRD_PARTY_NOTICES.md).

## License

MIT ([LICENSE](LICENSE)) for this project's own code in `contracts/`, `scripts/`, `watcher/` and `web/`. The third-party wasm in `wasm/` keeps its own licenses: see [wasm/THIRD_PARTY_NOTICES.md](wasm/THIRD_PARTY_NOTICES.md).
