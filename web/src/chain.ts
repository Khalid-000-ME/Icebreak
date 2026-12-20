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
import dep from "../../deployments/testnet.json";

export const D = dep;
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const EXPLORER = "https://stellar.expert/explorer/testnet";
export const server = new rpc.Server(RPC_URL);

const S7 = 10_000_000;
const S12 = 1_000_000_000_000n;

// Simulation needs a source account but signs nothing; any address works.
const READER = new Account(D.operator, "0");

async function read<T = any>(contractId: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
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
  usdcPrice: { price: bigint; timestamp: bigint } | null;
  terms: { name: string; coupon_bps: number; maturity: bigint; supply: bigint; max_ltv_bps: number } | null;
  usdc: ReserveView;
  rwa: ReserveView;
  poolRwaBalance: bigint;
  deli: PositionView;
}

export interface ReserveView {
  supplied: number; // underlying, whole tokens
  borrowed: number;
  cFactor: number; // 0-1
  lFactor: number;
  index: number;
}

export interface PositionView {
  collateralRwa: number;
  debtUsdc: number;
  collateralValue: number; // USD, NAV x amount
  borrowLimit: number; // USD, after collateral factor
  health: number | null; // Blend health factor: borrow limit / debt-weighted
}

function reserve(r: any): ReserveView {
  const b = BigInt(r.data.b_supply) * BigInt(r.data.b_rate) / S12;
  const d = BigInt(r.data.d_supply) * BigInt(r.data.d_rate) / S12;
  return {
    supplied: Number(b) / S7,
    borrowed: Number(d) / S7,
    cFactor: r.config.c_factor / S7,
    lFactor: r.config.l_factor / S7,
    index: r.config.index,
  };
}

export async function snapshot(): Promise<Snapshot> {
  const [cfg, admin, risk, gcfg, rwaPrice, usdcPrice, terms, rU, rR, bal, pos] = await Promise.all([
    read(D.pool, "get_config"),
    read<string>(D.pool, "get_admin"),
    read<Risk>(D.guard, "risk"),
    read(D.guard, "config"),
    read(D.nav_oracle, "lastprice", stellarAsset(D.rwa)),
    read(D.nav_oracle, "lastprice", stellarAsset(D.usdc)),
    read(D.nav_oracle, "terms", addr(D.rwa)),
    read(D.pool, "get_reserve", addr(D.usdc)),
    read(D.pool, "get_reserve", addr(D.rwa)),
    read<bigint>(D.rwa, "balance", addr(D.pool)),
    read(D.pool, "get_positions", addr(D.deli)),
  ]);
  const usdc = reserve(rU);
  const rwa = reserve(rR);

  // Deli's position, converted from Blend b/d tokens with the reserves' rates.
  const bTok = BigInt(pos.collateral?.[rwa.index] ?? pos.collateral?.get?.(rwa.index) ?? 0);
  const dTok = BigInt(pos.liabilities?.[usdc.index] ?? pos.liabilities?.get?.(usdc.index) ?? 0);
  const collateralRwa = Number((bTok * BigInt(rR.data.b_rate)) / S12) / S7;
  const debtUsdc = Number((dTok * BigInt(rU.data.d_rate)) / S12) / S7;
  const nav = rwaPrice ? Number(rwaPrice.price) / S7 : 0;
  const pu = usdcPrice ? Number(usdcPrice.price) / S7 : 0;
  const collateralValue = collateralRwa * nav;
  const borrowLimit = collateralValue * rwa.cFactor;
  const debtWeighted = usdc.lFactor > 0 ? (debtUsdc * pu) / usdc.lFactor : 0;

  return {
    at: new Date(),
    status: cfg.status,
    admin,
    risk,
    config: { max_nav_age: BigInt(gcfg.max_nav_age), shortfall_tolerance: BigInt(gcfg.shortfall_tolerance) },
    rwaPrice,
    usdcPrice,
    terms,
    usdc,
    rwa,
    poolRwaBalance: bal,
    deli: {
      collateralRwa,
      debtUsdc,
      collateralValue,
      borrowLimit,
      health: debtWeighted > 0 ? borrowLimit / debtWeighted : null,
    },
  };
}

// ---------- events ----------

export interface ChainEvent {
  ledger: number;
  at: string;
  tx: string;
  contract: string;
  kind: string;
  detail: string;
}

const GUARD_KINDS: Record<string, string> = {
  status: "Pool status changed",
  issuer: "Issuer flags attested",
  liq_start: "Liquidation started",
  liq_fill: "Liquidation filled",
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

function describe(contract: string, topic: any[], value: any): { kind: string; detail: string } | null {
  const t0 = String(topic[0]);
  const short = (a: any) => (typeof a === "string" ? `${a.slice(0, 4)}…${a.slice(-4)}` : String(a));
  if (contract === D.guard) {
    if (!GUARD_KINDS[t0]) return null;
    if (t0 === "status") {
      const [b, a, score] = value as any[];
      return { kind: GUARD_KINDS[t0], detail: `${statusName(Number(b))} → ${statusName(Number(a))} (risk ${score})` };
    }
    if (t0 === "issuer")
      return {
        kind: GUARD_KINDS[t0],
        detail: `required=${value.auth_required} revocable=${value.auth_revocable} clawback=${value.clawback_enabled}`,
      };
    return { kind: GUARD_KINDS[t0], detail: topic.slice(1).map(short).join(" ") };
  }
  if (contract === D.nav_oracle && t0 === "nav")
    return { kind: "NAV published", detail: `${(Number(value) / S7).toFixed(2)} USD` };
  if (contract === D.rwa && SAC_KINDS[t0]) {
    const target = topic.slice(1).find((x) => typeof x === "string" && !x.includes(":"));
    const who = target === D.pool ? "pool" : short(target);
    if (t0 === "set_authorized")
      return { kind: value ? "Issuer unfroze" : "Issuer froze", detail: who };
    return { kind: SAC_KINDS[t0], detail: `${(Number(value) / S7).toLocaleString()} DELI26 · ${who}` };
  }
  return null;
}

export async function events(): Promise<ChainEvent[]> {
  // RPC keeps a limited window of events; start at the oldest ledger it still has.
  const health = await server.getHealth();
  let start = Math.max(health.oldestLedger, D.start_ledger);
  const out: ChainEvent[] = [];
  const ids = [D.guard, D.nav_oracle, D.rwa];
  let cursor: string | undefined;
  // RPC scans a bounded ledger range per request, so keep paging until the cursor stops moving.
  for (let page = 0; page < 60; page++) {
    let res: rpc.Api.GetEventsResponse;
    try {
      res = await server.getEvents(
        cursor
          ? { cursor, filters: [{ type: "contract", contractIds: ids }], limit: 200 }
          : { startLedger: start, filters: [{ type: "contract", contractIds: ids }], limit: 200 },
      );
    } catch (e: any) {
      const m = /range:\s*(\d+)\s*-\s*(\d+)/.exec(String(e?.message ?? e));
      if (m && !cursor) {
        start = Number(m[1]);
        continue;
      }
      throw e;
    }
    for (const ev of res.events) {
      const contract = ev.contractId?.toString() ?? "";
      const d = describe(contract, ev.topic.map((t) => scValToNative(t)), scValToNative(ev.value));
      if (d) out.push({ ledger: ev.ledger, at: ev.ledgerClosedAt, tx: ev.txHash, contract, ...d });
    }
    if (!res.cursor || res.cursor === cursor) break;
    cursor = res.cursor;
  }
  return out.reverse();
}
