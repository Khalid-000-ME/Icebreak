// Everything an end user does with a guarded market, as real testnet transactions.
// It has no browser or wallet dependency: the caller passes a `Signer` (the user's wallet in the
// web app, a local test key in scripts/e2e-user.mjs), so the same code runs in both.
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Horizon,
  Networks,
  Operation,
  TransactionBuilder,
  rpc,
  scValToNative,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";

export const NETWORK = Networks.TESTNET;
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const FRIENDBOT = "https://friendbot.stellar.org";
/** Blend's testnet USDC, the asset every guarded pool lends. */
export const USDC = new Asset("USDC", "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56");

export const horizon = new Horizon.Server(HORIZON_URL);
export const soroban = new rpc.Server(RPC_URL);

/** Signs a transaction envelope (base64 XDR) and returns the signed envelope. */
export type Signer = (txXdr: string) => Promise<string>;

/** The contracts and assets of one market, as in deployments/markets/<CODE>.json. */
export interface MarketRef {
  code: string;
  pool: string;
  rwa: string; // asset contract (SAC)
  rwa_asset: string; // "CODE:ISSUER"
  usdc: string; // USDC asset contract
}

const S7 = 10_000_000;
export const toUnits = (x: number) => BigInt(Math.round(x * S7));
export const fromUnits = (x: bigint | number | string) => Number(BigInt(x)) / S7;
export const classicAsset = (s: string) => {
  const [code, issuer] = s.split(":");
  return new Asset(code, issuer);
};

// ---------- account ----------

export interface Holding {
  trusted: boolean; // trustline exists
  authorized: boolean; // issuer allows it to hold and move the asset
  balance: number;
}
export interface AccountState {
  exists: boolean;
  xlm: number;
  usdc: Holding;
  rwa: Holding;
}

const none: Holding = { trusted: false, authorized: false, balance: 0 };

function holding(acct: any, a: Asset): Holding {
  const b = acct.balances.find((x: any) => x.asset_code === a.code && x.asset_issuer === a.issuer);
  return b ? { trusted: true, authorized: b.is_authorized !== false, balance: Number(b.balance) } : none;
}

export async function accountState(address: string, m: MarketRef): Promise<AccountState> {
  try {
    const acct: any = await horizon.loadAccount(address);
    const native = acct.balances.find((x: any) => x.asset_type === "native");
    return { exists: true, xlm: Number(native?.balance ?? 0), usdc: holding(acct, USDC), rwa: holding(acct, classicAsset(m.rwa_asset)) };
  } catch (e: any) {
    if (e?.response?.status === 404) return { exists: false, xlm: 0, usdc: none, rwa: none };
    throw e;
  }
}

/** Create and fund a testnet account with 10,000 test XLM from Stellar's Friendbot. */
export async function fundWithFriendbot(address: string): Promise<void> {
  const r = await fetch(`${FRIENDBOT}/?addr=${encodeURIComponent(address)}`);
  if (r.ok) return;
  // Friendbot answers 400 when the account already exists; anything else is a real failure.
  if (r.status === 400 && (await horizon.loadAccount(address).then(() => true, () => false))) return;
  throw new Error(`Friendbot answered ${r.status}`);
}

// ---------- classic transactions (trustlines, DEX) ----------

async function sendClassic(address: string, ops: xdr.Operation[], sign: Signer): Promise<string> {
  const acct = await horizon.loadAccount(address);
  let b = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: NETWORK }).setTimeout(180);
  for (const op of ops) b = b.addOperation(op);
  const signed = await sign(b.build().toXDR());
  try {
    const res: any = await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, NETWORK));
    return res.hash;
  } catch (e: any) {
    const codes = e?.response?.data?.extras?.result_codes;
    throw new Error(codes ? `Stellar refused the transaction: ${JSON.stringify(codes)}` : e?.message ?? String(e));
  }
}

/** Ask to hold an asset. For a regulated asset the issuer must still approve the trustline. */
export function addTrustline(address: string, asset: Asset, sign: Signer) {
  return sendClassic(address, [Operation.changeTrust({ asset })], sign);
}

export interface Quote {
  usdc: number;
  path: Asset[];
}

/** Best price on the Stellar DEX for selling `xlm` test XLM for USDC. */
export async function quoteUsdc(xlm: number): Promise<Quote | null> {
  const r: any = await horizon.strictSendPaths(Asset.native(), xlm.toFixed(7), [USDC]).call();
  const best = r.records.sort((a: any, b: any) => Number(b.destination_amount) - Number(a.destination_amount))[0];
  if (!best) return null;
  return {
    usdc: Number(best.destination_amount),
    path: best.path.map((p: any) => (p.asset_type === "native" ? Asset.native() : new Asset(p.asset_code, p.asset_issuer))),
  };
}

/** Swap test XLM for USDC on the Stellar DEX, adding the USDC trustline first if needed. */
export async function buyUsdc(address: string, xlm: number, q: Quote, hasTrust: boolean, sign: Signer) {
  const ops: xdr.Operation[] = [];
  if (!hasTrust) ops.push(Operation.changeTrust({ asset: USDC }));
  ops.push(
    Operation.pathPaymentStrictSend({
      sendAsset: Asset.native(),
      sendAmount: xlm.toFixed(7),
      destination: address,
      destAsset: USDC,
      destMin: (q.usdc * 0.98).toFixed(7), // at most 2% worse than the quote
      path: q.path,
    }),
  );
  return sendClassic(address, ops, sign);
}

// ---------- Blend pool actions ----------

/** Blend v2 request types for pool.submit. */
export const REQ = { supply: 0, withdraw: 1, addCollateral: 2, removeCollateral: 3, borrow: 4, repay: 5 } as const;
export type ReqType = keyof typeof REQ;
export interface PoolRequest {
  type: ReqType;
  asset: string; // asset contract
  amount: bigint; // 7 decimals
}

export interface Positions {
  collateral: Record<string, bigint>;
  liabilities: Record<string, bigint>;
  supply: Record<string, bigint>;
}

function submitTx(source: any, from: string, pool: string, reqs: PoolRequest[]) {
  const requests = xdr.ScVal.scvVec(
    reqs.map((r) =>
      // a contracttype struct is a map with its keys in alphabetical order
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("address"), val: new Address(r.asset).toScVal() }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(r.amount, { type: "i128" }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("request_type"), val: nativeToScVal(REQ[r.type], { type: "u32" }) }),
      ]),
    ),
  );
  const who = new Address(from).toScVal();
  return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: NETWORK })
    .addOperation(new Contract(pool).call("submit", who, who, who, requests))
    .setTimeout(180)
    .build();
}

const asMap = (m: any): Record<string, bigint> => {
  const out: Record<string, bigint> = {};
  if (m instanceof Map) m.forEach((v, k) => (out[String(k)] = BigInt(v)));
  else for (const k of Object.keys(m ?? {})) out[k] = BigInt(m[k]);
  return out;
};
export const toPositions = (p: any): Positions => ({
  collateral: asMap(p?.collateral),
  liabilities: asMap(p?.liabilities),
  supply: asMap(p?.supply),
});

export type Preflight = { ok: true; after: Positions; fee: number } | { ok: false; reason: string; code?: number };

/**
 * Ask Blend what would happen, without signing anything: the pool runs the request in
 * simulation, with its real status, prices and health checks.
 */
export async function preflight(address: string, m: MarketRef, reqs: PoolRequest[]): Promise<Preflight> {
  const acct = await soroban.getAccount(address);
  const sim = await soroban.simulateTransaction(submitTx(acct, address, m.pool, reqs));
  if (rpc.Api.isSimulationError(sim)) return { ok: false, ...explain(sim.error) };
  // What the wallet will be asked to pay: the base fee plus Soroban's resource fee (compute + storage rent).
  const fee = (Number(BASE_FEE) + Number((sim as any).minResourceFee ?? 0)) / 1e7;
  return { ok: true, after: toPositions(scValToNative(sim.result!.retval)), fee };
}

/** Send the request to the pool, signed by the user. Resolves with the transaction hash once it succeeds. */
export async function submitToPool(address: string, m: MarketRef, reqs: PoolRequest[], sign: Signer): Promise<string> {
  const acct = await soroban.getAccount(address);
  let prepared;
  try {
    prepared = await soroban.prepareTransaction(submitTx(acct, address, m.pool, reqs));
  } catch (e: any) {
    throw new Error(explain(String(e?.message ?? e)).reason);
  }
  const signed = await sign(prepared.toXDR());
  const sent = await soroban.sendTransaction(TransactionBuilder.fromXDR(signed, NETWORK));
  if (sent.status === "ERROR") throw new Error(`The network rejected the transaction (${(sent.errorResult as any)?.result()?.switch()?.name ?? "error"})`);
  if (sent.status === "TRY_AGAIN_LATER") throw new Error("The network is busy and did not take the transaction. Nothing was sent: try again in a moment.");
  // The transaction is valid for 180 s (setTimeout above), so watch for that long. One failed read is not a failed transaction.
  const until = Date.now() + 185_000;
  while (Date.now() < until) {
    try {
      const got = await soroban.getTransaction(sent.hash);
      if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return sent.hash;
      if (got.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`The transaction failed on-chain (${sent.hash})`);
    } catch (e: any) {
      if (String(e?.message ?? "").startsWith("The transaction failed on-chain")) throw e;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Submitted, but no result after 3 minutes. Check it on the explorer before trying again: ${sent.hash}`);
}

/** Read-only contract call (simulation; nothing is signed or sent). */
export async function view<T = any>(contract: string, method: string, ...args: xdr.ScVal[]): Promise<T> {
  const tx = new TransactionBuilder(new Account(USDC.issuer!, "0"), { fee: BASE_FEE, networkPassphrase: NETWORK })
    .addOperation(new Contract(contract).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await soroban.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`${method}: ${sim.error}`);
  return scValToNative(sim.result!.retval) as T;
}

/** USD that `amount` of the market's asset can borrow: amount x NAV x collateral factor x USDC liability factor. */
export async function borrowLimit(m: MarketRef & { nav_oracle: string }, amount: number): Promise<number> {
  const stellar = (a: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(a).toScVal()]);
  const [px, rr, ru, pu] = await Promise.all([
    view(m.nav_oracle, "lastprice", stellar(m.rwa)),
    view(m.pool, "get_reserve", new Address(m.rwa).toScVal()),
    view(m.pool, "get_reserve", new Address(m.usdc).toScVal()),
    view(m.nav_oracle, "lastprice", stellar(m.usdc)),
  ]);
  return (amount * (Number(px.price) / S7) * (rr.config.c_factor / S7) * (ru.config.l_factor / S7)) / (Number(pu.price) / S7);
}

export async function positionsOf(address: string, pool: string): Promise<Positions> {
  const acct = await soroban.getAccount(address).catch(() => null);
  const src = acct ?? new Account(address, "0"); // a reader needs no real sequence
  const tx = new TransactionBuilder(src, { fee: BASE_FEE, networkPassphrase: NETWORK })
    .addOperation(new Contract(pool).call("get_positions", new Address(address).toScVal()))
    .setTimeout(30)
    .build();
  const sim = await soroban.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return toPositions(scValToNative(sim.result!.retval));
}

// ---------- plain-English errors ----------

/** Blend v2 pool errors (names from the pool wasm's contract spec) and Stellar Asset Contract errors. */
const POOL_ERRORS: Record<number, string> = {
  1200: "Blend rejected the request as malformed (check the amount).",
  1204: "The pool's admin can't move it to that status.",
  1205: "This would make the loan unsafe: the collateral would no longer cover the debt with the required margin. Borrow less, repay some, or add collateral.",
  1206: "The pool is paused for this action. RWA Guard paused it to protect lenders (see the pool status above).",
  1207: "Not enough USDC left in the pool for that much. Try a smaller amount.",
  1208: "Blend limits how many different positions one account can hold in this pool.",
  1210: "There's no trustworthy price right now (a price is too old, fewer than two USDC oracles are fresh, or they disagree by more than 2%), so Blend won't value this loan. Try again once prices are fresh.",
  1212: "A liquidation auction is already running on this account.",
  1220: "The pool has reached its supply cap for this asset.",
  1223: "This reserve is disabled in the pool.",
  1224: "The collateral is below the pool's minimum.",
};
const TOKEN_ERRORS: Record<number, string> = {
  10: "Not enough balance for that amount.",
  11: "The issuer hasn't authorized your account for this asset, or has frozen it.",
  13: "Your account can't hold this asset yet. For USDC, swap test XLM for USDC first; for the bond, use Request approval.",
};

export function explain(raw: string): { reason: string; code?: number } {
  const m = /Error\(Contract, #(\d+)\)/.exec(raw);
  if (m) {
    const code = Number(m[1]);
    const msg = POOL_ERRORS[code] ?? TOKEN_ERRORS[code];
    if (msg) return { reason: msg, code };
    return { reason: `The contract refused the request (error #${code}).`, code };
  }
  if (/trustline entry is missing/i.test(raw)) return { reason: TOKEN_ERRORS[13] };
  if (/not authorized|is deauthorized/i.test(raw)) return { reason: TOKEN_ERRORS[11] };
  if (/balance is not sufficient|resulting balance is not within/i.test(raw)) return { reason: TOKEN_ERRORS[10] };
  if (/Account not found/i.test(raw)) return { reason: "This account doesn't exist on testnet yet. Fund it with Friendbot first." };
  return { reason: raw.split("\n")[0].slice(0, 240) };
}
