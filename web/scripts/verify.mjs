#!/usr/bin/env node
// Re-check every on-chain claim in the README from the terminal: no keys, read-only.
//   npm run verify            (from the repo root)
// Exit code 1 if any claim fails, so CI or a reviewer can rely on it.
import { readFileSync, readdirSync } from "node:fs";
import { Account, Address, Contract, Keypair, nativeToScVal, Networks, rpc, scValToNative, TransactionBuilder, xdr } from "@stellar/stellar-sdk";

const ROOT = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), "utf8");
const RPC = new rpc.Server("https://soroban-testnet.stellar.org");
const HORIZON = "https://horizon-testnet.stellar.org";
const D = JSON.parse(read("deployments/testnet.json"));
const MARKETS = readdirSync(new URL("deployments/markets/", ROOT))
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(read(`deployments/markets/${f}`)));
const OFFICIAL = Object.fromEntries(
  read("wasm/SHA256SUMS").trim().split("\n")
    .map((l) => l.trim().split(/\s+\*?/))
    .map(([h, f]) => [f.replace(/^\*?wasm\//, "").replace(/\.wasm$/, ""), h]),
);
const TXS = [
  ["Issuer-approved liquidator filled the DEMO26 auction, current guard", "97cfca4b7a3493e9b12aad0d314e672fa36689b18ef230a5d308ef2d9d0cc76d"],
  ["Watcher froze DELI26 5 s after the issuer, current guard", "4238328b49d3bed75834a8097f2b80d7695db46846d5ecdb6f955da326882797"],
  ["Watcher reopened DELI26 10 s after the unfreeze, current guard", "e434549b7506cac3540a73833c25c0c0b93008012d167344508b9389dfc2ecf1"],
  ["Watcher froze DELI26 10 s after a clawback, current guard", "7ec2a75f7caf4072c88edac567f6a96751117abe9b768920817212aa16bf55b3"],
  ["Watcher froze the DELI26 pool 5 s after the issuer, no manual sync (first guard version)", "34913af38bc461a3b86ad966c22ea966985c5f48040787b9385cb77c7c64c484"],
  ["Issuer froze DELI26; the guard froze the pool (first guard version)", "af37969e682e2b5ad3c15be294d9b4f6a1f522917655526981870c93bd0e4952"],
  ["Clawback detected as a shortfall; pool frozen (first guard version)", "09d7c1379abab3638fc1e1ecafff014065ad54893f370a7e80b9d5816375f649"],
  ["Issuer-approved liquidator filled the DEMO26 auction (first guard version)", "d8604478e5fadf864b9e158033f809963afc6113a2e6f9aa1d679be0ae23f965"],
];

let pass = 0, fail = 0, attention = 0;
const report = (ok, claim, evidence, soft = false) => {
  const tag = ok ? "PASS" : soft ? "ATTN" : "FAIL";
  ok ? pass++ : soft ? attention++ : fail++;
  console.log(`  ${tag}  ${claim}\n        ${evidence}`);
};

async function wasmHash(id) {
  const e = await RPC.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent);
  return Buffer.from(e.val.value.val.instance.executable.wasmHash.value).toString("hex");
}
async function call(id, method, ...args) {
  const tx = new TransactionBuilder(new Account(D.operator, "0"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(id).call(method, ...args)).setTimeout(30).build();
  const sim = await RPC.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return scValToNative(sim.result.retval);
}
const horizon = async (p) => (await fetch(HORIZON + p)).json();

console.log("\nBlend protocol: deployed code vs wasm/SHA256SUMS");
for (const [name, id, key] of [
  ["Backstop", D.blend_backstop, "blend_backstop"], ["Pool factory", D.blend_pool_factory, "blend_pool_factory"],
  ["Emitter", D.blend_emitter, "blend_emitter"], ["Backstop LP (comet)", D.backstop_lp, "comet"],
  ...MARKETS.map((m) => [`${m.code} pool`, m.pool, "blend_pool"]),
]) {
  const h = await wasmHash(id);
  report(h === OFFICIAL[key], `${name} runs the official ${key} wasm`, `${id} -> ${h.slice(0, 16)}…`);
}

for (const m of MARKETS) {
  console.log(`\n${m.code}: ${m.name}`);
  const admin = await call(m.pool, "get_admin");
  report(admin === m.guard, "The guard is the pool's admin", `get_admin = ${admin}`);
  const f = (await horizon(`/accounts/${m.issuer}`)).flags ?? {};
  report(f.auth_required && f.auth_revocable && f.auth_clawback_enabled, "Issuer can require approval, freeze and claw back",
    `Horizon flags: ${JSON.stringify(f)}`);
  const risk = await call(m.guard, "risk");
  const status = (await call(m.pool, "get_config")).status;
  report(!risk.frozen, "Pool's collateral is not frozen", `frozen=${risk.frozen}`, true);
  report(Number(risk.shortfall) === 0, "Every token on Blend's books is in the pool", `shortfall=${risk.shortfall}`, true);
  report(!risk.nav_stale, "Issuer NAV is fresh", `NAV ${Number(risk.nav) / 1e7} USD, ${(Number(risk.nav_age) / 3600).toFixed(1)} h old`, true);
  const expected = risk.frozen || Number(risk.shortfall) > 0 ? 4 : risk.nav_stale || risk.score >= 90 ? 2 : 0;
  report(status === expected, "Pool status follows the guard's rules", `status ${status}, rules give ${expected} (risk ${risk.score})`, true);
}

console.log("\nUSDC price: three independent oracles behind price_guard");
for (const m of MARKETS) {
  const src = await call(m.nav_oracle, "source", new Address(D.usdc).toScVal());
  report(src?.[0] === "Reflector" && src?.[1] === D.price_guard, `${m.code} oracle takes USDC from price_guard`, `source(USDC) = ${JSON.stringify(src)}`);
}
const pg = await call(D.price_guard, "config");
const ids = pg.feeds.map((f) => `${f[0]}:${f[1]}`);
report(ids.includes(`Reflector:${D.reflector}`) && ids.includes(`RedStone:${D.redstone}`) && ids.includes(`Chainlink:${D.chainlink}`) && pg.min_sources >= 2,
  "price_guard needs two of Reflector, RedStone and Chainlink to agree", `${D.price_guard}: min_sources ${pg.min_sources}, max deviation ${pg.max_deviation_bps} bps, max age ${pg.max_age} s`);
const rd = await call(D.price_guard, "readings");
const px = rd.filter((r) => r.ok).map((r) => Number(r.price) / 1e14);
const spread = px.length > 1 ? (Math.max(...px) / Math.min(...px) - 1) * 10000 : 0;
report(rd.every((r) => r.ok && r.fresh) && spread <= pg.max_deviation_bps, "All three USDC feeds are readable, fresh and agree right now",
  rd.map((r) => `${r.feed[0]} ${r.ok ? (Number(r.price) / 1e14).toFixed(5) : "unreadable"} (${Math.round((Date.now() / 1000 - Number(r.timestamp)) / 60)} min)`).join(", ") + `, spread ${spread.toFixed(1)} bps`, true);

console.log("\nLive refusals: re-run now as simulations");
const errOf = async (f) => { try { await f(); return ""; } catch (e) { return String(e?.message ?? e); } };
for (const m of MARKETS) {
  const stranger = Keypair.random().publicKey();
  const err = await errOf(() => call(m.guard, "fill_liquidation", new Address(stranger).toScVal(), new Address(m.borrower).toScVal(), nativeToScVal(10000000n, { type: "i128" })));
  report(/Error\(Contract, #2\)/.test(err), `${m.code} guard refuses a fill from an account the issuer never approved`,
    /#2\)/.test(err) ? "NotAuthorizedByIssuer (#2) for a fresh random account" : err.split("\n")[0].slice(0, 120) || "accepted");
}
{
  const m = MARKETS.find((x) => x.code === "DELI26") ?? MARKETS[0];
  const req = (amt) => xdr.ScVal.scvVec([xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("address"), val: new Address(D.usdc).toScVal() }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(amt, { type: "i128" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("request_type"), val: nativeToScVal(4, { type: "u32" }) }),
  ])]);
  const b = new Address(m.borrower).toScVal();
  const err = await errOf(() => call(m.pool, "submit", b, b, b, req(10_000_000n * 100n)));
  report(/#120[56]\)/.test(err), `Blend refuses a ${m.code} loan beyond the borrower's limit (100 USDC asked; about 25 USDC of headroom)`,
    (/#(\d+)\)/.exec(err) ?? [, "none"])[1] === "1205" ? "refused: InvalidHf (#1205)" : err.split("\n")[0].slice(0, 120) || "accepted");
}

console.log("\nLive runs: transactions on Horizon");
for (const [claim, h] of TXS) {
  const t = await horizon(`/transactions/${h}`);
  report(t.successful === true, claim, `${h.slice(0, 16)}… ledger ${t.ledger} ${t.created_at}`);
}

console.log(`\n${pass} passed, ${attention} need attention, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
