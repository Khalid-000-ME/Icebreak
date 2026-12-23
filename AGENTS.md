# AGENTS.md

Guide for agents and contributors working on RWA Guard.

## Layout
- `contracts/guard`: Soroban contract that is the Blend pool's admin and sets its status from issuer state.
- `contracts/nav_oracle`: SEP-40 price feed: issuer NAV for the bond, price_guard for USDC.
- `contracts/price_guard`: USDC price as the median of Reflector, RedStone and Chainlink. Needs two fresh feeds; returns no price if too few are fresh or one it uses is more than 2% off.
- `wasm/`: Blend v2 and comet wasm exactly as installed on testnet (`sha256sum -c wasm/SHA256SUMS`).
- `scripts/`: testnet deploy and operations (bash, Stellar CLI 30+). Markets: `scripts/markets/<CODE>.sh`.
- `watcher/`: Node process that calls `guard.sync` seconds after an issuer action.
- `web/`: Vite + TypeScript app over the live contracts. `src/pages/` one entry per HTML page (`account.ts` is
  Lend & borrow, with any Stellar wallet), `src/lib/` chain reads (`chain.ts`), user transactions (`userflow.ts`, no browser
  dependency, signer passed in), wallets through Stellar Wallets Kit (`wallet.ts`: Varial, xBull, LOBSTR, Albedo, Hana, Rabet; not MetaMask, which signs for mainnet only), on-chain checks (`verify.ts`), watcher reactions and the freeze-run replay (`watch.ts`), layout and visuals, `src/styles/`.
- `deployments/`: public contract IDs (`testnet.json`, `markets/`) and run logs (`runs/`). No secrets.
- `vercel.json`: builds `web/` for the live app at https://icebreakapp.vercel.app.

## Setup
- Rust stable with `wasm32v1-none`, Stellar CLI 30.x, Node 22.12+. On Windows, run the bash scripts from Git Bash or WSL.
- Keys live in `$HOME/.config/rwaguard` (set by `scripts/params.sh`). Never commit them, never put a secret in a file.

## Commands
- Quick start (Node 22.12+, no keys): `npm run setup`, then `npm run verify` (33 read-only on-chain checks)
  and `npm run demo` (web app). `npm run watch` runs a watcher on a fresh Friendbot-funded account.
- Tests: `cargo test --workspace` (runs against Blend's real wasm).
- Build contracts: `stellar contract build`.
- Deploy everything to testnet: `bash scripts/deploy.sh`; add a market: `bash scripts/add_market.sh <CODE>`.
- Keeper (every market): `bash scripts/keeper.sh`. Watcher: `bash scripts/watcher.sh`.
- Issuer actions: `bash scripts/issuer.sh <CODE> freeze|unfreeze|clawback <amt>|restore <amt>|nav <price> [--no-sync]`,
  `pending`, `approve <G...> [tokens]`, `freeze-holder <G...>`, `unfreeze-holder <G...>`.
- User journey on testnet (needs issuer keys; DEMO26 by default): `npm run e2e`.
- Demos: `bash scripts/demo.sh DELI26`, `bash scripts/liquidation_demo.sh` (DEMO26).
- Web: `cd web && npm ci && npm run dev`.

## Rules
- No mocks or simulated data in the product. Test doubles stay in `#[cfg(test)]`.
- DELI26 NAV stays 1.00. DEMO26 is a labelled test bond and is the only one whose NAV moves in demos.
