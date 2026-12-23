// Independent checks of every claim the project makes, run live in the browser
// against Stellar testnet RPC and Horizon. Nothing here trusts our own scripts:
// each check reads the chain and compares it with a reference.
import { Address, Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import * as U from "./userflow";
import sums from "../../../wasm/SHA256SUMS?raw";
import { D, MARKETS, Market, read, server, snapshot, statusName, usdcFeeds } from "./chain";

export const HORIZON = "https://horizon-testnet.stellar.org";

/** Official Blend v2 wasm hashes, from wasm/SHA256SUMS in this repo. */
export const OFFICIAL: Record<string, string> = Object.fromEntries(
  sums
    .trim()
    .split("\n")
    .map((l) => l.trim().split(/\s+\*?/))
    .map(([h, f]) => [f.replace(/^\*?wasm\//, "").replace(/\.wasm$/, ""), h]),
);

export type Verdict = "pass" | "fail" | "attention";
export interface Check {
  group: string;
  claim: string;
  verdict: Verdict;
  evidence: string; // HTML: what was read and where
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** The wasm hash a contract is running, read from its instance ledger entry. */
export async function wasmHash(contract: string): Promise<string> {
  const e = await server.getContractData(contract, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent);
  // SDK 17 decodes ledger entries into plain objects: entry -> ContractData -> ScVal instance -> executable.
  const ins = (e.val as any).value.val.instance;
  return hex(ins.executable.wasmHash.value);
}

async function horizon<T = any>(path: string): Promise<T> {
  const r = await fetch(`${HORIZON}${path}`);
  if (!r.ok) throw new Error(`Horizon ${r.status} for ${path}`);
  return r.json();
}

const ex = (kind: string, id: string, t?: string) =>
  `<a class="mono" href="https://stellar.expert/explorer/testnet/${kind}/${id}" target="_blank" rel="noopener">${t ?? `${id.slice(0, 6)}…${id.slice(-4)}`}</a>`;

async function codeCheck(group: string, what: string, contract: string, official: string): Promise<Check> {
  const got = await wasmHash(contract);
  const want = OFFICIAL[official];
  return {
    group,
    claim: `${what} runs ${official === "comet" ? "Blend's comet LP" : `Blend's official ${official.replace("blend_", "").replace("_", " ")}`} code, unchanged`,
    verdict: got === want ? "pass" : "fail",
    evidence: `${ex("contract", contract)} runs wasm <code>${got.slice(0, 12)}…</code>; <code>wasm/SHA256SUMS</code> says <code>${(want ?? "?").slice(0, 12)}…</code>`,
  };
}

async function marketChecks(m: Market): Promise<Check[]> {
  const g = m.code;
  const [s, acct, poolHash] = await Promise.all([snapshot(m), horizon(`/accounts/${m.issuer}`), codeCheck(g, `The ${g} pool`, m.pool, "blend_pool")]);
  const f = acct.flags ?? {};
  const now = Math.floor(Date.now() / 1000);
  const navAge = s.rwaPrice ? now - Number(s.rwaPrice.timestamp) : Infinity;
  const maxAge = Number(s.config.max_nav_age);
  // What the guard's rules say the status should be right now.
  const expected = s.risk.frozen || Number(s.risk.shortfall) > 0 ? 4 : s.risk.nav_stale || s.risk.score >= 90 ? 2 : 0;
  return [
    poolHash,
    {
      group: g,
      claim: `The guard is the ${g} pool's admin`,
      verdict: s.admin === m.guard ? "pass" : "fail",
      evidence: `<code>pool.get_admin()</code> returns ${ex("contract", s.admin)}; guard is ${ex("contract", m.guard)}`,
    },
    {
      group: g,
      claim: `${g} is a regulated asset: its issuer can require approval, freeze and claw back`,
      verdict: f.auth_required && f.auth_revocable && f.auth_clawback_enabled ? "pass" : "fail",
      evidence: `Horizon flags on ${ex("account", m.issuer)}: required=${f.auth_required}, revocable=${f.auth_revocable}, clawback=${f.auth_clawback_enabled}`,
    },
    {
      group: g,
      claim: `The pool's ${g} collateral is not frozen by the issuer`,
      verdict: s.risk.frozen ? "attention" : "pass",
      evidence: `<code>authorized(pool)</code> on ${ex("contract", m.rwa)} is ${!s.risk.frozen}`,
    },
    {
      group: g,
      claim: `Every ${g} token on Blend's books is really in the pool`,
      verdict: Number(s.risk.shortfall) > 0 ? "attention" : "pass",
      evidence: `pool holds ${(Number(s.poolRwaBalance) / 1e7).toLocaleString()} ${g}; shortfall ${(Number(s.risk.shortfall) / 1e7).toLocaleString()}`,
    },
    {
      group: g,
      claim: `The issuer's NAV is fresh (under ${maxAge / 3600} h old)`,
      verdict: navAge < maxAge ? "pass" : "attention",
      evidence: `NAV ${s.rwaPrice ? (Number(s.rwaPrice.price) / 1e7).toFixed(2) : "?"} USD from ${ex("contract", m.nav_oracle)}, published ${Math.round(navAge / 60)} min ago`,
    },
    {
      group: g,
      claim: `The pool's status follows the guard's rules right now`,
      verdict: s.status === expected ? "pass" : "attention",
      evidence: `pool is <b>${statusName(s.status)}</b> (${s.status}); rules give ${statusName(expected)} (${expected}) for risk ${s.risk.score}${s.status !== expected ? ". A sync is due: the watcher or keeper will apply it" : ""}`,
    },
  ];
}

/** USDC price: three independent oracles behind price_guard, and every pool's oracle wired to it. */
async function usdcChecks(): Promise<Check[]> {
  const g = "USDC price";
  const [cfg, feeds, sources] = await Promise.all([
    read<any>(D.price_guard, "config"),
    usdcFeeds(),
    Promise.all(MARKETS.map((m) => read<any>(m.nav_oracle, "source", new Address(D.usdc).toScVal()))),
  ]);
  const ids = cfg.feeds.map((f: any) => `${f[0]}:${f[1]}`);
  const wanted = [`Reflector:${D.reflector}`, `RedStone:${D.redstone}`, `Chainlink:${D.chainlink}`];
  const bad = feeds.filter((f) => !f.ok || !f.fresh);
  const prices = feeds.filter((f) => f.ok).map((f) => f.price);
  const spread = prices.length > 1 ? (Math.max(...prices) / Math.min(...prices) - 1) * 100 : 0;
  return [
    ...MARKETS.map((m, i) => ({
      group: g,
      claim: `The ${m.code} pool's oracle takes USDC from price_guard`,
      verdict: (sources[i]?.[0] === "Reflector" && sources[i]?.[1] === D.price_guard ? "pass" : "fail") as Verdict,
      evidence: `<code>source(USDC)</code> on ${ex("contract", m.nav_oracle)} is ${sources[i]?.[1] === D.price_guard ? `price_guard ${ex("contract", D.price_guard)} (plugged in through the oracle's Reflector-style source slot)` : `<code>${sources[i]?.[0]}</code> ${sources[i]?.[1] ? ex("contract", sources[i][1]) : ""}`}`,
    })),
    {
      group: g,
      claim: "price_guard needs at least two of three independent oracles (Reflector, RedStone, Chainlink) to agree",
      verdict: wanted.every((w) => ids.includes(w)) && cfg.min_sources >= 2 ? "pass" : "fail",
      evidence: `${ex("contract", D.price_guard)} reads ${cfg.feeds.map((f: any) => `${f[0]} ${ex("contract", f[1])}`).join(", ")}; needs ${cfg.min_sources} fresh, within ${cfg.max_deviation_bps / 100}% of the median, under ${Number(cfg.max_age) / 3600} h old`,
    },
    {
      group: g,
      claim: "All three USDC feeds are readable, fresh and agree right now",
      verdict: bad.length === 0 && spread * 100 <= cfg.max_deviation_bps ? "pass" : "attention",
      evidence: feeds.map((f) => `${f.name} ${f.ok ? `$${f.price.toFixed(5)}, ${Math.round((Date.now() / 1000 - f.timestamp) / 60)} min old` : "unreadable"}`).join(" · ") + ` · spread ${spread.toFixed(3)}%`,
    },
  ];
}

/** Refusals, re-run live as simulations: Blend and the guard must say no, with the right error. */
async function refusalChecks(): Promise<Check[]> {
  const g = "Live refusals";
  const out: Check[] = [];
  for (const m of MARKETS) {
    const stranger = Keypair.random().publicKey();
    let err = "";
    try {
      await U.view(m.guard, "fill_liquidation", new Address(stranger).toScVal(), new Address(m.borrower).toScVal(), xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: xdr.Int64.fromString("0"), lo: xdr.Uint64.fromString("10000000") })));
    } catch (e: any) {
      err = String(e?.message ?? e);
    }
    out.push({
      group: g,
      claim: `The ${m.code} guard refuses a liquidation fill from an account the issuer never approved`,
      verdict: /Error\(Contract, #2\)/.test(err) ? "pass" : "fail",
      evidence: `simulated <code>fill_liquidation</code> on ${ex("contract", m.guard)} from a fresh random account: ${/#2\)/.test(err) ? "<code>NotAuthorizedByIssuer</code> (#2)" : (err.split("\n")[0] || "accepted").slice(0, 120)}`,
    });
  }
  const m = MARKETS[0];
  const s = await snapshot(m);
  // Beyond the limit, but within the pool's cash where possible: otherwise Blend refuses on liquidity (#1207)
  // before it reaches the health check this claim is about.
  const room = Math.max(0, s.borrower.borrowLimit - s.borrower.debtUsdc);
  let over = Math.ceil(room + s.borrower.borrowLimit * 0.1 + 1);
  if (over > s.usdc.borrowable && Math.floor(s.usdc.borrowable) > room) over = Math.floor(s.usdc.borrowable);
  const ref = { code: m.code, pool: m.pool, rwa: m.rwa, rwa_asset: m.rwa_asset, usdc: D.usdc };
  const r = await U.preflight(m.borrower, ref, [{ type: "borrow", asset: D.usdc, amount: U.toUnits(over) }]);
  const want = s.status <= 1 ? 1205 : 1206;
  out.push({
    group: g,
    claim: `Blend refuses a ${m.code} loan beyond the borrower's limit`,
    verdict: !r.ok && r.code === want ? "pass" : !r.ok && r.code === 1207 ? "attention" : s.status <= 1 ? "fail" : "attention",
    evidence: `simulated a ${over} USDC borrow for ${ex("account", m.borrower)} (limit ${s.borrower.borrowLimit.toFixed(2)}, debt ${s.borrower.debtUsdc.toFixed(2)}): ${r.ok ? "accepted" : `refused, error #${r.code ?? "?"}`}${!r.ok && r.code === 1207 ? " (not enough USDC in the pool to test the health check)" : ""}`,
  });
  return out;
}

/** Headline transactions from the README's live runs. Horizon keeps full history. */
export const PROOF_TXS: [string, string][] = [
  ["Issuer-approved liquidator filled the DEMO26 auction, on the current guard", "97cfca4b7a3493e9b12aad0d314e672fa36689b18ef230a5d308ef2d9d0cc76d"],
  ["Watcher froze the DELI26 pool 5 s after the issuer's freeze, on the current guard", "4238328b49d3bed75834a8097f2b80d7695db46846d5ecdb6f955da326882797"],
  ["Watcher reopened the pool 10 s after the issuer's unfreeze, on the current guard", "e434549b7506cac3540a73833c25c0c0b93008012d167344508b9389dfc2ecf1"],
  ["Watcher froze the pool 10 s after a 100 DELI26 clawback, on the current guard", "7ec2a75f7caf4072c88edac567f6a96751117abe9b768920817212aa16bf55b3"],
  ["Watcher froze the DELI26 pool 5 s after the issuer's freeze, with no manual sync (watcher run, first guard version)", "34913af38bc461a3b86ad966c22ea966985c5f48040787b9385cb77c7c64c484"],
  ["Issuer froze DELI26 and the guard froze the pool, so new borrowing was refused (issuer-powers run, first guard version)", "af37969e682e2b5ad3c15be294d9b4f6a1f522917655526981870c93bd0e4952"],
  ["Clawback detected as a shortfall and the pool frozen (issuer-powers run, first guard version)", "09d7c1379abab3638fc1e1ecafff014065ad54893f370a7e80b9d5816375f649"],
  ["Issuer-approved liquidator filled the DEMO26 auction (liquidation run, first guard version)", "d8604478e5fadf864b9e158033f809963afc6113a2e6f9aa1d679be0ae23f965"],
];

async function txCheck([claim, hash]: [string, string]): Promise<Check> {
  try {
    const t = await horizon(`/transactions/${hash}`);
    return {
      group: "Live runs",
      claim,
      verdict: t.successful ? "pass" : "fail",
      evidence: `${ex("tx", hash, `${hash.slice(0, 10)}…`)} · ledger ${t.ledger} · ${String(t.created_at).replace("T", " ").replace("Z", " UTC")} · successful=${t.successful}`,
    };
  } catch (e: any) {
    return { group: "Live runs", claim, verdict: "fail", evidence: `could not load ${ex("tx", hash)}: ${e.message}` };
  }
}

/** Run every check; `onResult` fires as each group finishes so the page fills in progressively. */
export async function runAll(onResult: (c: Check[]) => void) {
  const jobs: Promise<void>[] = [
    Promise.all([
      codeCheck("Blend protocol", "The Blend backstop", D.blend_backstop, "blend_backstop"),
      codeCheck("Blend protocol", "The Blend pool factory", D.blend_pool_factory, "blend_pool_factory"),
      codeCheck("Blend protocol", "The Blend emitter", D.blend_emitter, "blend_emitter"),
      codeCheck("Blend protocol", "The backstop LP", D.backstop_lp, "comet"),
    ]).then(onResult),
    ...MARKETS.map((m) => marketChecks(m).then(onResult)),
    Promise.all(PROOF_TXS.map(txCheck)).then(onResult),
    usdcChecks().then(onResult),
    refusalChecks().then(onResult),
  ];
  const settled = await Promise.allSettled(jobs);
  settled.forEach((r, i) => {
    if (r.status === "rejected")
      onResult([{ group: i === 0 ? "Blend protocol" : MARKETS[i - 1]?.code ?? (i === MARKETS.length + 1 ? "Live runs" : i === MARKETS.length + 2 ? "USDC price" : "Live refusals"), claim: "Checks could not run", verdict: "fail", evidence: String(r.reason?.message ?? r.reason) }]);
  });
}
