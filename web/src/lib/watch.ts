// What the watcher and the guards did, read from Horizon (kept for good) and Stellar RPC
// (about 7 days). The watcher runs on the operator's machine; the site can only see its
// transactions, so everything here is on-chain evidence, not a status report from it.
import { humanizeEvents, scValToNative, xdr } from "@stellar/stellar-sdk";
import { D, MARKETS, Market, server, statusName } from "./chain";
import watcherLog from "../../../deployments/runs/watcher-log.jsonl?raw";

export const HORIZON = "https://horizon-testnet.stellar.org";

async function horizon<T = any>(path: string): Promise<T> {
  const r = await fetch(`${HORIZON}${path}`);
  if (!r.ok) throw new Error(`Horizon ${r.status} for ${path}`);
  return r.json();
}

const decode = (p: { value: string }) => scValToNative(xdr.ScVal.fromXDR(p.value, "base64"));

/** A contract call from Horizon's operation list: which contract, which function. */
interface Call { hash: string; at: string; contract: string; fn: string; ok: boolean }
async function calls(account: string, limit: number): Promise<Call[]> {
  const r = await horizon(`/accounts/${account}/operations?order=desc&limit=${limit}`);
  return r._embedded.records
    .filter((o: any) => o.type === "invoke_host_function" && o.parameters?.length >= 2)
    .map((o: any) => ({
      hash: o.transaction_hash,
      at: o.created_at,
      contract: String(decode(o.parameters[0])),
      fn: String(decode(o.parameters[1])),
      ok: o.transaction_successful,
    }));
}

const ACTION: Record<string, string> = {
  set_authorized: "authorization change",
  clawback: "clawback",
  mint: "mint",
  publish_nav: "NAV published",
};

export interface Reaction {
  market: string;
  sync: string;
  syncAt: string;
  /** The issuer's transaction just before the sync, if there was one within two minutes. */
  trigger?: { hash: string; at: string; action: string };
  latency?: number;
}

function marketOf(guard: string): Market | undefined {
  return MARKETS.find((m) => m.guard === guard || m.previous_guards?.includes(guard));
}

/**
 * The watcher's recent guard.sync calls, each paired with the issuer action it followed.
 * Reaction time is the gap between the two transactions' ledger close times (5 s steps).
 */
export async function watcherReactions(): Promise<Reaction[]> {
  const [mine, ...issuers] = await Promise.all([calls(D.watcher, 100), ...MARKETS.map((m) => calls(m.issuer, 100))]);
  const byIssuer = new Map(MARKETS.map((m, i) => [m.code, issuers[i].filter((c) => c.ok)]));
  return mine
    .filter((c) => c.ok && c.fn === "sync")
    .flatMap((c) => {
      const m = marketOf(c.contract);
      if (!m) return [];
      const t = Date.parse(c.at);
      const before = byIssuer.get(m.code)!.find((x) => Date.parse(x.at) <= t && t - Date.parse(x.at) <= 120_000);
      return [
        {
          market: m.code,
          sync: c.hash,
          syncAt: c.at,
          trigger: before && { hash: before.hash, at: before.at, action: ACTION[before.fn] ?? before.fn },
          latency: before ? (t - Date.parse(before.at)) / 1000 : undefined,
        },
      ];
    });
}

// ---------- replay of the recorded freeze run ----------

interface LogRow {
  market: string; trigger: string; trigger_tx: string; sync_tx: string;
  status_before: number; status_after: number; latency_s: number;
}
const LOG: LogRow[] = watcherLog.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

/** The issuer-powers run on the current DELI26 guard (2026-12-21, 20:46-20:48 UTC). */
const RUN: [string, string][] = [
  ["1712c10951bd6b2e928db9b1d39bd4a5f50000a2475daf12a60b8130434b7c1f", "The issuer freezes the DELI26 the pool holds"],
  ["0da9f4dbf15ccd401b8d7cb8503be1d3a2f971fc027829264de5ffe178bbe5c9", "The issuer unfreezes it"],
  ["f3d70ffb2c10fa122e31af9884a74cbca5352a15e12bae6193cffa8f8de19d7e", "The issuer claws 100 DELI26 back out of the pool"],
  ["c9fcf86a8e734691192681b0530556253b0738e30b733b0f123672ec6ea60c75", "The issuer mints the 100 DELI26 back"],
];

export interface ReplayStep {
  who: "issuer" | "watcher";
  title: string;
  hash: string;
  /** Pool status after this step, and where that number came from. */
  status: number;
  statusFrom: "events" | "log";
  at?: string;
  ledger?: number;
  ok?: boolean;
  score?: number;
  latency?: number;
}

async function txInfo(hash: string) {
  const t = await horizon(`/transactions/${hash}`);
  return { at: t.created_at as string, ledger: t.ledger as number, ok: t.successful as boolean };
}

/** The guard's status_changed event in a sync transaction, while the RPC still has it. */
async function statusChange(hash: string): Promise<{ before: number; after: number; score: number } | null> {
  try {
    const t: any = await server.getTransaction(hash);
    if (t.status !== "SUCCESS") return null;
    const ev = humanizeEvents((t.events?.contractEventsXdr ?? []).flat()).find((e: any) => e.topics?.[0] === "status_changed");
    if (ev) return { before: Number(ev.data.before), after: Number(ev.data.after), score: Number(ev.data.score) };
    const r = scValToNative(t.returnValue);
    return { before: Number(r.status_before), after: Number(r.status_after), score: Number(r.risk.score) };
  } catch {
    return null;
  }
}

export async function replaySteps(): Promise<ReplayStep[]> {
  const rows = RUN.map(([h, title]) => ({ title, row: LOG.find((r) => r.trigger_tx === h)! }));
  const out = await Promise.all(
    rows.map(async ({ title, row }) => {
      const [ti, si, ch] = await Promise.all([txInfo(row.trigger_tx), txInfo(row.sync_tx), statusChange(row.sync_tx)]);
      const issuer: ReplayStep = { who: "issuer", title, hash: row.trigger_tx, status: ch?.before ?? row.status_before, statusFrom: ch ? "events" : "log", ...ti };
      const after = ch?.after ?? row.status_after;
      const watcher: ReplayStep = {
        who: "watcher",
        title: `The watcher sees the event and calls guard.sync(): the guard sets the pool ${statusName(after)}`,
        hash: row.sync_tx,
        status: after,
        statusFrom: ch ? "events" : "log",
        score: ch?.score,
        latency: (Date.parse(si.at) - Date.parse(ti.at)) / 1000,
        ...si,
      };
      return [issuer, watcher];
    }),
  );
  return out.flat();
}
