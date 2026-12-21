#!/usr/bin/env node
// End-to-end run of the web app's user journey on testnet, as a brand-new user.
// It uses the same code as the Account page (src/lib/userflow.ts) and signs with a
// throwaway key instead of Freighter. The issuer approval step calls scripts/issuer.sh,
// so it needs the project's issuer keys; it runs on DEMO26, the labelled test bond.
//   node --experimental-strip-types web/scripts/e2e-user.mjs [MARKET]      (from the repo root)
import { readFileSync, appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import * as U from "../src/lib/userflow.ts";

const ROOT = new URL("../../", import.meta.url);
const CODE = process.argv[2] ?? "DEMO26";
const D = JSON.parse(readFileSync(new URL("deployments/testnet.json", ROOT), "utf8"));
const M = JSON.parse(readFileSync(new URL(`deployments/markets/${CODE}.json`, ROOT), "utf8"));
const m = { code: CODE, pool: M.pool, rwa: M.rwa, rwa_asset: M.rwa_asset, usdc: D.usdc, nav_oracle: M.nav_oracle };
const LOG = new URL("deployments/runs/user-journey-run.txt", ROOT);

const kp = Keypair.random();
const me = kp.publicKey();
const sign = async (x) => {
  const tx = TransactionBuilder.fromXDR(x, U.NETWORK);
  tx.sign(kp);
  return tx.toXDR();
};
const out = (s) => {
  console.log(s);
  appendFileSync(LOG, s + "\n");
};
const tx = (label, h) => out(`  ${label.padEnd(44)} https://stellar.expert/explorer/testnet/tx/${h}`);
const expect = (cond, what) => {
  if (!cond) {
    out(`  FAILED: ${what}`);
    process.exit(1);
  }
  out(`  ok: ${what}`);
};
const usdc = (n) => U.toUnits(n);

appendFileSync(LOG, `\n=== User journey on ${CODE}, ${new Date().toISOString()} ===\n`);
out(`New user ${me}`);

await U.fundWithFriendbot(me);
let s = await U.accountState(me, m);
expect(s.exists && s.xlm > 9000, `Friendbot funded the account (${s.xlm} XLM)`);

const q = await U.quoteUsdc(3000);
expect(q && q.usdc > 5, `DEX quote: 3000 XLM -> ${q?.usdc} USDC`);
tx("Bought USDC on the Stellar DEX", await U.buyUsdc(me, 3000, q, s.usdc.trusted, sign));
s = await U.accountState(me, m);
expect(s.usdc.balance > 5, `Holds ${s.usdc.balance} USDC`);

// Lender
const lend = [{ type: "supply", asset: D.usdc, amount: usdc(5) }];
const pf = await U.preflight(me, m, lend);
expect(pf.ok, `Pre-flight: Blend would accept lending 5 USDC`);
tx("Lent 5 USDC to the pool", await U.submitToPool(me, m, lend, sign));
tx("Withdrew 2 USDC", await U.submitToPool(me, m, [{ type: "withdraw", asset: D.usdc, amount: usdc(2) }], sign));

// Borrower: a regulated asset needs the issuer's approval
tx(`Requested approval: ${CODE} trustline`, await U.addTrustline(me, U.classicAsset(M.rwa_asset), sign));
s = await U.accountState(me, m);
expect(s.rwa.trusted && !s.rwa.authorized, `Trustline exists and waits for the issuer`);

const pending = execFileSync("bash", ["scripts/issuer.sh", CODE, "pending"], { cwd: ROOT, encoding: "utf8" });
expect(pending.includes(me), `Issuer's pending list shows the new user`);
execFileSync("bash", ["scripts/issuer.sh", CODE, "approve", me, "1000000000"], { cwd: ROOT, stdio: "ignore" });
s = await U.accountState(me, m);
expect(s.rwa.authorized && s.rwa.balance === 100, `Issuer approved the user and allocated ${s.rwa.balance} ${CODE}`);

const limit = await U.borrowLimit(m, 100);
out(`  100 ${CODE} can borrow up to ${limit.toFixed(2)} USDC (NAV x collateral factor x liability factor, read on-chain)`);
const tooMuch = await U.preflight(me, m, [
  { type: "addCollateral", asset: M.rwa, amount: usdc(100) },
  { type: "borrow", asset: D.usdc, amount: usdc(Math.ceil(limit * 1.2)) },
]);
expect(!tooMuch.ok && tooMuch.code === 1205, `Pre-flight refuses a loan 20% over the limit: "${tooMuch.ok ? "" : tooMuch.reason}"`);

tx(`Posted 100 ${CODE} and borrowed 3 USDC`, await U.submitToPool(me, m, [
  { type: "addCollateral", asset: M.rwa, amount: usdc(100) },
  { type: "borrow", asset: D.usdc, amount: usdc(3) },
], sign));
let p = await U.positionsOf(me, M.pool);
expect(Object.keys(p.liabilities).length === 1, `Blend shows the loan`);

tx("Repaid the loan in full", await U.submitToPool(me, m, [{ type: "repay", asset: D.usdc, amount: usdc(3.01) }], sign));
tx(`Took back 100 ${CODE}`, await U.submitToPool(me, m, [{ type: "removeCollateral", asset: M.rwa, amount: usdc(100) }], sign));
p = await U.positionsOf(me, M.pool);
expect(Object.keys(p.liabilities).length === 0 && Object.keys(p.collateral).length === 0, `No debt and no collateral left`);
out("Journey complete.");
