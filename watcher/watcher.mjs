// Real-time watcher: reacts to issuer actions within seconds instead of waiting
// for the 12-hour keeper. Every 5 s it reads new events from each market's
// Stellar Asset Contract (set_authorized, clawback, mint touching the pool) and
// NAV oracle (nav_published). On a match it calls that market's guard.sync,
// which anyone may call: the watcher key has no special role.
// Every 60 s it also dry-runs each guard's sync and sends it if the status would
// change, which catches changes with no event (a NAV going stale).
// Each reaction is appended to deployments/runs/watcher-log.jsonl.
//   npm run watch                             (anyone: uses a fresh testnet account)
//   WATCHER_SECRET=S... node watcher.mjs      (scripts/watcher.sh passes the project's watcher key)
import { readFileSync, readdirSync, appendFileSync } from "node:fs";
import { Contract, Keypair, Networks, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";

const ROOT = new URL("../deployments/", import.meta.url);
// Every request times out: a connection left half-open (Wi-Fi drop, PC sleep) must fail and be retried,
// not hang the loop forever with no error in the log.
const server = new rpc.Server("https://soroban-testnet.stellar.org", { timeout: 15_000 });
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Retry a startup step until it works (the network may not be up yet at logon), backing off 5 s to 60 s. */
async function untilOk(what, fn) {
  for (let wait = 5_000; ; wait = Math.min(wait * 2, 60_000)) {
    try {
      return await fn();
    } catch (e) {
      log(`${what} failed (${e?.message ?? e}), retrying in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
}
// guard.sync is permissionless, so any funded testnet account can run a watcher.
// Without WATCHER_SECRET, use a fresh throwaway key funded by Friendbot (kept in memory only).
let me;
if (process.env.WATCHER_SECRET) me = Keypair.fromSecret(process.env.WATCHER_SECRET);
else {
  me = Keypair.random();
  await untilOk("Friendbot", async () => {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${me.publicKey()}`, { signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`Friendbot could not fund a watcher account (HTTP ${r.status})`);
  });
  console.log(`no WATCHER_SECRET set: using a fresh Friendbot-funded testnet account ${me.publicKey()}`);
}
// Markets are re-read every round, so a guard replaced by scripts/replace_guard.sh is used at once.
let markets = [];
const byContract = new Map();
function loadMarkets() {
  const next = readdirSync(new URL("markets/", ROOT))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(new URL(`markets/${f}`, ROOT), "utf8")));
  for (const m of next) {
    const old = markets.find((o) => o.code === m.code);
    if (old && old.guard !== m.guard) log(`${m.code}: guard changed ${old.guard} -> ${m.guard}`);
  }
  markets = next;
  byContract.clear();
  for (const m of markets) { byContract.set(m.rwa, m); byContract.set(m.nav_oracle, m); }
}
loadMarkets();

function trigger(m, contract, topics) {
  const name = String(topics[0]);
  if (contract === m.nav_oracle) return name === "nav_published" ? "nav_published" : null;
  if (["set_authorized", "clawback", "mint"].includes(name) && topics.includes(m.pool)) return name;
  return null;
}

async function sync(m) {
  const acct = await server.getAccount(me.publicKey());
  let tx = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(m.guard).call("sync")).setTimeout(60).build();
  tx = await server.prepareTransaction(tx);
  tx.sign(me);
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error(`sync ${sent.hash} ${res.status}`);
  const out = scValToNative(res.returnValue);
  return { hash: sent.hash, ledger: res.ledger, closedAt: Number(res.createdAt), out };
}

/** Dry-run guard.sync: what the pool status would become right now, without sending anything. */
async function wouldChange(m) {
  const acct = await server.getAccount(me.publicKey());
  const tx = new TransactionBuilder(acct, { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(m.guard).call("sync")).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate sync ${m.code}: ${sim.error}`);
  const out = scValToNative(sim.result.retval);
  return out.status_before !== out.status_after;
}

let cursor;
let round = 0;
let start = await untilOk("reading the latest ledger", async () => (await server.getLatestLedger()).sequence);
log(`watching ${markets.map((m) => `${m.code} (guard ${m.guard})`).join(", ")} from ledger ${start} as ${me.publicKey()}`);
for (;;) {
  try {
    loadMarkets();
    const ids = [...byContract.keys()]; // RPC: at most 5 IDs per filter
    const filters = Array.from({ length: Math.ceil(ids.length / 5) }, (_, i) => ({ type: "contract", contractIds: ids.slice(i * 5, i * 5 + 5) }));
    let res;
    try {
      res = await server.getEvents(cursor ? { cursor, filters, limit: 200 } : { startLedger: start, filters, limit: 200 });
    } catch (e) {
      // After a long sleep the cursor or start ledger falls out of the RPC's event window, and every later read
      // would fail the same way. Start again from the latest ledger; the 60 s drift check covers the gap.
      if (/range|cursor|startLedger|ledger range/i.test(String(e?.message ?? e))) {
        const latest = (await server.getLatestLedger()).sequence;
        log(`event window lost (${e?.message ?? e}): restarting from ledger ${latest}`);
        cursor = undefined;
        start = latest;
      }
      throw e;
    }
    cursor = res.cursor ?? cursor;
    const due = new Map(); // market code -> first triggering event this round
    for (const ev of res.events) {
      const contract = ev.contractId?.toString() ?? "";
      const m = byContract.get(contract);
      const why = m && trigger(m, contract, ev.topic.map((t) => scValToNative(t)));
      if (why && !due.has(m.code)) due.set(m.code, { m, why, ev });
    }
    for (const { m, why, ev } of due.values()) {
      log(`${m.code}: ${why} in ${ev.txHash} (ledger ${ev.ledger}), syncing`);
      let s;
      try {
        s = await sync(m);
      } catch (e) {
        // One market's failed sync doesn't stop the others; the drift check retries it within 60 s.
        log(`${m.code}: sync failed (${e?.message ?? e}), the drift check will retry`);
        continue;
      }
      const latency = s.closedAt - Date.parse(ev.ledgerClosedAt) / 1000;
      const row = {
        market: m.code, trigger: why, trigger_tx: ev.txHash, trigger_ledger: ev.ledger,
        sync_tx: s.hash, sync_ledger: s.ledger, status_before: s.out.status_before,
        status_after: s.out.status_after, latency_s: latency,
      };
      appendFileSync(new URL("runs/watcher-log.jsonl", ROOT), JSON.stringify(row) + "\n");
      log(`${m.code}: pool status ${row.status_before} -> ${row.status_after}, ${latency}s after the ${why}`);
    }
  } catch (e) {
    log("error:", e?.message ?? e);
  }
  // Every 60 s: catch changes that emit no event, such as a NAV crossing its 24 h limit.
  if (++round % 12 === 0)
    for (const m of markets) {
      try {
        if (await wouldChange(m)) {
          log(`${m.code}: status drift found (no event), syncing`);
          const s = await sync(m);
          appendFileSync(new URL("runs/watcher-log.jsonl", ROOT), JSON.stringify({
            market: m.code, trigger: "drift", sync_tx: s.hash, sync_ledger: s.ledger,
            status_before: s.out.status_before, status_after: s.out.status_after,
          }) + "\n");
          log(`${m.code}: pool status ${s.out.status_before} -> ${s.out.status_after} (drift)`);
        }
      } catch (e) {
        log("drift check error:", e?.message ?? e);
      }
    }
  await sleep(5000);
}
