// Keep RWA Guard's own contracts alive and callable: pay testnet rent with ExtendFootprintTTL so every
// entry the guards, NAV oracles and price_guard touch stays at or above TARGET ledgers of TTL.
//
// Why: the contracts call extend_ttl(100_000 -> 500_000) on entries below 100k ledgers. At testnet's
// current rent price that extension costs more than the 429.5 XLM cap on one transaction's fee, so
// every call fails once an entry drops under 100k. Topping entries up from outside, in transactions
// kept under the cap, keeps them above the threshold.
//
//   PAYER_SECRET=S... node watcher/keepalive.mjs <target-ttl-ledgers> [--dry] [--only DELI26]
//   exit 3 = the payer reached PAYER_FLOOR (default 1000 XLM): rerun with another payer.
//   Target for "callable until date D": 100000 + (D - now) / 5 s per ledger.
import { readFileSync, readdirSync } from "node:fs";
import { Contract, Keypair, Networks, Operation, rpc, SorobanDataBuilder, TransactionBuilder, Address, xdr } from "@stellar/stellar-sdk";

const RPC = "https://soroban-testnet.stellar.org";
const server = new rpc.Server(RPC);
const MAX_FEE_XLM = 380; // per transaction, under the uint32 fee cap with margin
const args = process.argv.slice(2);
const TARGET = Number(args[0]);
const DRY = args.includes("--dry");
const ONLY = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
if (!(TARGET > 0)) throw new Error("usage: keepalive.mjs <target-ttl-ledgers> [--dry] [--only CODE]");
const SECRET = process.env.PAYER_SECRET ?? process.env.WATCHER_SECRET;
const kp = SECRET ? Keypair.fromSecret(SECRET) : null;
if (!kp && !DRY) throw new Error("PAYER_SECRET is required unless --dry");
const payer = kp ? kp.publicKey() : "GCS5RUM5745CG6TRXK2W6TP3I5ZF3FDP4E7S2LZFEHWF7Y2NBKIARFD5";

const root = new URL("../deployments/", import.meta.url);
const D = JSON.parse(readFileSync(new URL("testnet.json", root)));
const markets = readdirSync(new URL("markets/", root)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))
  .filter((c) => !ONLY || c === ONLY).map((c) => ({ code: c, ...JSON.parse(readFileSync(new URL(`markets/${c}.json`, root))) }));

// The calls whose footprints we keep alive.
const calls = markets.flatMap((m) => [[m.guard, "sync", []], [m.guard, "risk", []]]);
if (!ONLY) calls.push([D.price_guard, "lastprice", [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(D.usdc).toScVal()])]]);

const build = async (ops, data) => {
  const acct = await server.getAccount(payer);
  const b = new TransactionBuilder(acct, { fee: "100", networkPassphrase: Networks.TESTNET });
  ops.forEach((o) => b.addOperation(o));
  if (data) b.setSorobanData(data);
  return b.setTimeout(120).build();
};
const keys = new Map();
for (const [id, fn, a] of calls) {
  const s = await server.simulateTransaction(await build([new Contract(id).call(fn, ...a)]));
  if (rpc.Api.isSimulationError(s)) { console.log(`skip ${id.slice(0, 6)}.${fn}: ${s.error.slice(0, 80)}`); continue; }
  for (const k of s.transactionData.getReadOnly().concat(s.transactionData.getReadWrite())) keys.set(k.toXDR("base64"), k);
}

const ttlLeft = async () => {
  const latest = (await server.getLatestLedger()).sequence;
  const r = await (await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [...keys.keys()] } }) })).json();
  return new Map(r.result.entries.map((e) => [e.key, e.liveUntilLedgerSeq - latest]));
};
// LedgerKey XDR: a 4-byte type (7 = contract code), then for code the 32-byte wasm hash.
const isCode = (k) => Buffer.from(k, "base64").readUInt32BE(0) === 7;
const simFee = async (keyList, extendTo) => {
  const tx = await build([Operation.extendFootprintTtl({ extendTo })], new SorobanDataBuilder().setReadOnly(keyList).build());
  const s = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(s)) throw new Error(s.error.slice(0, 200));
  return { tx, s, fee: Number(s.minResourceFee) / 1e7 };
};
const send = async ({ tx, s }) => {
  const ready = rpc.assembleTransaction(tx, s).build();
  ready.sign(kp);
  const sent = await server.sendTransaction(ready);
  if (sent.status === "ERROR") throw new Error("send failed: " + JSON.stringify(sent.errorResult ?? sent).slice(0, 200));
  for (let i = 0; i < 40; i++) {
    const g = await server.getTransaction(sent.hash);
    if (g.status === "SUCCESS") return sent.hash;
    if (g.status === "FAILED") throw new Error("failed " + sent.hash);
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error("timeout " + sent.hash);
};

let spent = 0;
const left = await ttlLeft();
const todo = [...left].filter(([, l]) => l < TARGET).map(([k, l]) => ({ k, l, code: isCode(k) }));
console.log(`${keys.size} entries in the footprints, ${todo.length} below ${TARGET} ledgers; payer ${payer}`);

// Cheap entries (data and instances) in one batch; each code entry on its own. Every transaction is
// sized from a priced probe so it stays under MAX_FEE_XLM.
const FLOOR = Number(process.env.PAYER_FLOOR ?? 1000); // never take the payer below this many XLM
const balance = async () => Number((await (await fetch(`https://horizon-testnet.stellar.org/accounts/${payer}`)).json())
  .balances.find((b) => b.asset_type === "native").balance);
const groups = [];
const dataKeys = todo.filter((t) => !t.code).map((t) => t.k);
if (dataKeys.length) groups.push({ label: `${dataKeys.length} data/instance entries`, keys: dataKeys });
for (const t of todo.filter((t) => t.code)) groups.push({ label: "code " + Buffer.from(t.k, "base64").subarray(4, 8).toString("hex"), keys: [t.k] });
for (const g of groups) {
  let cur = Math.min(...g.keys.map((k) => left.get(k)));
  while (cur < TARGET) {
    const probe = await simFee(g.keys.map((k) => keys.get(k)), cur + 2000);
    const perLedger = Math.max(probe.fee / 2000, 1e-9);
    const step = Math.min(TARGET + 200 - cur, Math.floor(MAX_FEE_XLM / perLedger));
    if (DRY) { const est = perLedger * (TARGET + 200 - cur); spent += est; console.log(`${g.label}: ${cur} → ${TARGET + 200}, ≈ ${est.toFixed(1)} XLM (dry)`); break; }
    let n = step, q = await simFee(g.keys.map((k) => keys.get(k)), cur + n);
    while (q.fee > MAX_FEE_XLM) { // costs aren't linear when entries start at different TTLs: shrink and re-price
      n = Math.floor(n * (MAX_FEE_XLM / q.fee) * 0.95);
      q = await simFee(g.keys.map((k) => keys.get(k)), cur + n);
    }
    if ((await balance()) - q.fee < FLOOR) { console.log(`payer below ${FLOOR} XLM floor; spent ≈ ${spent.toFixed(1)} XLM`); process.exit(3); }
    const hash = await send(q); spent += q.fee;
    const now = await ttlLeft();
    cur = Math.min(...g.keys.map((k) => now.get(k)));
    console.log(`${g.label}: → ${cur} ledgers, ${q.fee.toFixed(2)} XLM, tx ${hash.slice(0, 12)}`);
  }
}
console.log(`${DRY ? "estimated" : "spent"} ≈ ${spent.toFixed(1)} XLM`);
