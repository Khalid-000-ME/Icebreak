// Read-only access to the live testnet deployment. Every value shown in the
// app comes from these calls; nothing is cached or made up.
import {
  Account,
  Address,
  Contract,
  Networks,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import dep from "../../../deployments/testnet.json";

export const D = dep;

/** One guarded market: deployments/markets/<CODE>.json, written by scripts/add_market.sh. */
export interface Market {
  code: string; name: string; guard: string; pool: string; nav_oracle: string; rwa: string;
  rwa_asset: string; issuer: string; borrower: string; lender: string;
  /** Guards replaced by scripts/replace_guard.sh; their events stay in the feed. */
  previous_guards?: string[];
}
const files = import.meta.glob<Market>("../../../deployments/markets/*.json", { eager: true, import: "default" });
export const MARKETS: Market[] = Object.values(files).sort((a, b) => a.code.localeCompare(b.code));
/** Market chosen with ?m=CODE, else the first (DELI26). */
export function currentMarket(): Market {
  const want = new URLSearchParams(location.search).get("m");
  return MARKETS.find((m) => m.code === want) ?? MARKETS[0];
}
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const server = new rpc.Server(RPC_URL);

const S7 = 10_000_000;
const S12 = 1_000_000_000_000n;

// Simulation needs a source account but signs nothing; any address works.
const READER = new Account(D.operator, "0");

export async function read<T = any>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = new TransactionBuilder(READER, { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return scValToNative(sim.result!.retval) as T;
}

const addr = (a: string) => new Address(a).toScVal();
const stellarAsset = (a: string) =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(a).toScVal()]);

export interface Risk {
  score: number;
  frozen: boolean;
  shortfall: bigint;
  nav: bigint;
  nav_age: bigint;
  nav_stale: boolean;
  liquidity_score: number;
  flags: { auth_required: boolean; auth_revocable: boolean; clawback_enabled: boolean; attested_at: bigint };
}

export interface Snapshot {
  at: Date;
  status: number;
  admin: string;
  risk: Risk;
  config: { max_nav_age: bigint; shortfall_tolerance: bigint };
  rwaPrice: { price: bigint; timestamp: bigint } | null;
  /** USDC price the pool uses: the median from price_guard, rescaled to 7 decimals. */
  usdcPrice: { price: bigint; timestamp: bigint } | null;
  /** Each upstream USDC feed price_guard reads (Reflector, RedStone, Chainlink). */
  usdcFeeds: FeedReading[];
  terms: { name: string; coupon_bps: number; maturity: bigint; supply: bigint; max_ltv_bps: number } | null;
  usdc: ReserveView;
  rwa: ReserveView;
  poolRwaBalance: bigint;
  borrower: PositionView;
  /** USDC debt Blend moved to the backstop after a liquidation left it uncovered (bad debt). */
  backstopDebt: number;
  /** Share of borrowers' interest that goes to the backstop (pool config bstop_rate), 0-1. */
  backstopRate: number;
}

export interface FeedReading {
  name: string; // "Reflector" | "RedStone" | "Chainlink"
  contract: string;
  price: number; // USD
  timestamp: number; // seconds
  fresh: boolean;
  ok: boolean;
}

/** Every feed's reading from price_guard, the contract that gives the pools their USDC price. */
export async function usdcFeeds(): Promise<FeedReading[]> {
  const rows = await read<any[]>(D.price_guard, "readings");
  return rows.map((r) => ({
    name: String(r.feed[0]),
    contract: String(r.feed[1]),
    price: Number(r.price) / 1e14,
    timestamp: Number(r.timestamp),
    fresh: r.fresh,
    ok: r.ok,
  }));
}

export interface ReserveView {
  supplied: number; // underlying, whole tokens
  borrowed: number;
  cFactor: number; // 0-1
  lFactor: number;
  index: number;
  bRate: number; // underlying per b-token
  dRate: number; // underlying per d-token
  /** Borrowed ÷ supplied, 0-1. */
  util: number;
  /** Blend refuses a borrow that would take utilization above this (0-1). */
  maxUtil: number;
  /** What can still be borrowed before maxUtil: maxUtil × supplied − borrowed. */
  borrowable: number;
  /** Yearly rate borrowers pay now, 0-1: Blend v2's rate curve with this reserve's settings. */
  borrowApr: number;
  /** Yearly rate lenders earn now, 0-1: the borrow rate × utilization, less the backstop's share. */
  supplyApr: number;
}

export interface PositionView {
  collateralRwa: number;
  debtUsdc: number;
  collateralValue: number; // USD, NAV x amount
  borrowLimit: number; // USDC: value x collateral factor x USDC liability factor (Blend's rule)
  health: number | null; // Blend health factor: borrow limit / debt-weighted
  priced: boolean; // false when the NAV or the USDC price is missing: Blend can't value the loan, so limit and health mean nothing
}

/**
 * Blend v2's interest rate curve (pool/src/pool/interest.rs, calc_accrual): a base rate that climbs
 * with utilization in three legs (to the target, to 95%, above 95%), scaled by the reserve's
 * interest-rate modifier. All settings are 7-decimal fixed point, read from get_reserve.
 */
export function borrowRate(cfg: any, irMod: number, util: number): number {
  const f = (x: any) => Number(x) / S7;
  const [base, r1, r2, r3, target] = [f(cfg.r_base), f(cfg.r_one), f(cfg.r_two), f(cfg.r_three), f(cfg.util)];
  if (util <= target) return (util / target * r1 + base) * irMod;
  if (util <= 0.95) return ((util - target) / (0.95 - target) * r2 + r1 + base) * irMod;
  return ((util - 0.95) / 0.05) * r3 + irMod * (r2 + r1 + base);
}

function reserve(r: any, bstopRate: number): ReserveView {
  const b = BigInt(r.data.b_supply) * BigInt(r.data.b_rate) / S12;
  const d = BigInt(r.data.d_supply) * BigInt(r.data.d_rate) / S12;
  const util = b > 0n ? Number(d) / Number(b) : 0;
  const borrowApr = borrowRate(r.config, Number(r.data.ir_mod) / S7, util);
  return {
    util,
    maxUtil: Number(r.config.max_util) / S7,
    borrowable: Math.max(0, (Number(r.config.max_util) / S7) * (Number(b) / S7) - Number(d) / S7),
    borrowApr,
    supplyApr: borrowApr * util * (1 - bstopRate),
    supplied: Number(b) / S7,
    borrowed: Number(d) / S7,
    cFactor: r.config.c_factor / S7,
    lFactor: r.config.l_factor / S7,
    index: r.config.index,
    bRate: Number(r.data.b_rate) / 1e12,
    dRate: Number(r.data.d_rate) / 1e12,
  };
}

export async function snapshot(M: Market = currentMarket()): Promise<Snapshot> {
  const [cfg, admin, risk, gcfg, rwaPrice, usdcPrice, terms, rU, rR, bal, pos, bpos, feeds] = await Promise.all([
    read(M.pool, "get_config"),
    read<string>(M.pool, "get_admin"),
    read<Risk>(M.guard, "risk"),
    read(M.guard, "config"),
    read(M.nav_oracle, "lastprice", stellarAsset(M.rwa)),
    read(M.nav_oracle, "lastprice", stellarAsset(D.usdc)),
    read(M.nav_oracle, "terms", addr(M.rwa)),
    read(M.pool, "get_reserve", addr(D.usdc)),
    read(M.pool, "get_reserve", addr(M.rwa)),
    read<bigint>(M.rwa, "balance", addr(M.pool)),
    read(M.pool, "get_positions", addr(M.borrower)),
    read(M.pool, "get_positions", addr(D.blend_backstop)),
    usdcFeeds(),
  ]);
  const bstop = Number(cfg.bstop_rate) / S7;
  const usdc = reserve(rU, bstop);
  const rwa = reserve(rR, bstop);

  // The borrower's position, converted from Blend b/d tokens with the reserves' rates.
  const bTok = BigInt(pos.collateral?.[rwa.index] ?? pos.collateral?.get?.(rwa.index) ?? 0);
  const dTok = BigInt(pos.liabilities?.[usdc.index] ?? pos.liabilities?.get?.(usdc.index) ?? 0);
  const collateralRwa = Number((bTok * BigInt(rR.data.b_rate)) / S12) / S7;
  const debtUsdc = Number((dTok * BigInt(rU.data.d_rate)) / S12) / S7;
  const nav = rwaPrice ? Number(rwaPrice.price) / S7 : 0;
  const pu = usdcPrice ? Number(usdcPrice.price) / S7 : 0;
  const collateralValue = collateralRwa * nav;
  const borrowLimit = pu > 0 ? (collateralValue * rwa.cFactor * usdc.lFactor) / pu : 0;

  return {
    at: new Date(),
    status: cfg.status,
    admin,
    risk,
    config: { max_nav_age: BigInt(gcfg.max_nav_age), shortfall_tolerance: BigInt(gcfg.shortfall_tolerance) },
    rwaPrice,
    usdcPrice,
    usdcFeeds: feeds,
    terms,
    usdc,
    rwa,
    poolRwaBalance: bal,
    backstopRate: bstop,
    backstopDebt:
      Number((BigInt(bpos.liabilities?.[usdc.index] ?? bpos.liabilities?.get?.(usdc.index) ?? 0) * BigInt(rU.data.d_rate)) / S12) / S7,
    borrower: {
      collateralRwa,
      debtUsdc,
      collateralValue,
      borrowLimit,
      health: debtUsdc > 0 && rwaPrice && usdcPrice ? borrowLimit / debtUsdc : null,
      priced: !!(rwaPrice && usdcPrice),
    },
  };
}

// ---------- events ----------

const GUARD_KINDS: Record<string, string> = {
  status_changed: "Pool status changed",
  issuer_attested: "Issuer flags attested",
  liquidation_started: "Liquidation started",
  liquidation_filled: "Liquidation filled",
};
const SAC_KINDS: Record<string, string> = {
  set_authorized: "Issuer authorization",
  clawback: "Issuer clawback",
  mint: "Issuer mint",
};
const STATUS_NAME: Record<number, string> = {
  0: "active",
  1: "active",
  2: "on ice",
  3: "on ice",
  4: "frozen",
  5: "frozen",
  6: "setup",
};
export const statusName = (s: number) => STATUS_NAME[s] ?? `status ${s}`;
const ISSUER_ACTIONS = ["set_authorized", "clawback", "mint", "nav_published"];

export interface ChainEvent {
  ledger: number;
  at: string;
  tx: string;
  contract: string;
  market: string;
  name: string; // raw event name
  kind: string;
  detail: string;
  /** Guard status change: seconds after the issuer action that caused it, when the two are separate transactions. */
  reactedIn?: number;
}

const short = (a: any) => (typeof a === "string" ? `${a.slice(0, 4)}…${a.slice(-4)}` : String(a));

function describe(m: Market, contract: string, topic: any[], value: any): { kind: string; detail: string } | null {
  const t0 = String(topic[0]);
  if (contract === m.guard || m.previous_guards?.includes(contract)) {
    if (t0 === "status_changed")
      return {
        kind: GUARD_KINDS[t0],
        detail: `${statusName(Number(value.before))} → ${statusName(Number(value.after))} (risk ${value.score})`,
      };
    if (t0 === "issuer_attested")
      return {
        kind: GUARD_KINDS[t0],
        detail: `required=${value.auth_required} revocable=${value.auth_revocable} clawback=${value.clawback_enabled}`,
      };
    if (t0 === "liquidation_started") return { kind: GUARD_KINDS[t0], detail: `borrower ${short(topic[1])}` };
    if (t0 === "liquidation_filled")
      return {
        kind: GUARD_KINDS[t0],
        detail: `${(Number(value.seized) / S7).toLocaleString()} ${m.code} to ${short(topic[1])} · borrower ${short(topic[2])}`,
      };
    return null;
  }
  if (contract === m.nav_oracle && t0 === "nav_published")
    return { kind: "NAV published", detail: `${(Number(value.nav) / S7).toFixed(2)} USD` };
  if (contract === m.rwa && SAC_KINDS[t0]) {
    const target = topic.slice(1).find((x) => typeof x === "string" && !x.includes(":") && x !== m.issuer);
    const who = target === m.pool ? "pool" : short(target);
    if (t0 === "set_authorized")
      return { kind: who !== "pool" ? (value ? "Issuer authorized holder" : "Issuer froze holder") : value ? "Issuer unfroze" : "Issuer froze", detail: who };
    return { kind: SAC_KINDS[t0], detail: `${(Number(value) / S7).toLocaleString()} ${m.code} · ${who}` };
  }
  return null;
}

/** Every market's events since deployment, newest first. */
export async function events(): Promise<ChainEvent[]> {
  // RPC keeps a limited window of events; start at the oldest ledger it still has.
  const health = await server.getHealth();
  let start = Math.max(health.oldestLedger, D.start_ledger);
  const owner = new Map<string, Market>();
  for (const m of MARKETS) for (const c of [m.guard, ...(m.previous_guards ?? []), m.nav_oracle, m.rwa]) owner.set(c, m);
  // RPC limits: at most 5 contract IDs per filter, 5 filters per request.
  const ids = [...owner.keys()];
  const filters = Array.from({ length: Math.ceil(ids.length / 5) }, (_, i) => ({
    type: "contract" as const,
    contractIds: ids.slice(i * 5, i * 5 + 5),
  }));
  const out: ChainEvent[] = [];
  let cursor: string | undefined;
  // RPC scans a bounded ledger range per request, so keep paging until the cursor stops moving.
  for (let page = 0; page < 60; page++) {
    let res: rpc.Api.GetEventsResponse;
    try {
      res = await server.getEvents(
        cursor ? { cursor, filters, limit: 200 } : { startLedger: start, filters, limit: 200 },
      );
    } catch (e: any) {
      const r = /range:\s*(\d+)\s*-\s*(\d+)/.exec(String(e?.message ?? e));
      if (r && !cursor) {
        start = Number(r[1]);
        continue;
      }
      throw e;
    }
    for (const ev of res.events) {
      const contract = ev.contractId?.toString() ?? "";
      const m = owner.get(contract);
      if (!m) continue;
      const topic = ev.topic.map((t) => scValToNative(t));
      const d = describe(m, contract, topic, scValToNative(ev.value));
      if (d)
        out.push({ ledger: ev.ledger, at: ev.ledgerClosedAt, tx: ev.txHash, contract, market: m.code, name: String(topic[0]), ...d });
    }
    if (!res.cursor || res.cursor === cursor) break;
    cursor = res.cursor;
  }
  // Reaction time: a status change in a later transaction than the issuer action before it
  // (the watcher's or keeper's sync, not a script that syncs in the same breath).
  const last = new Map<string, ChainEvent>();
  for (const e of out) {
    if (ISSUER_ACTIONS.includes(e.name)) last.set(e.market, e);
    else if (e.name === "status_changed") {
      const t = last.get(e.market);
      if (t && t.tx !== e.tx) e.reactedIn = (Date.parse(e.at) - Date.parse(t.at)) / 1000;
      last.delete(e.market);
    }
  }
  return out.reverse();
}
