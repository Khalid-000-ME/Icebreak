// Lend & borrow: the end-user page. Connect a Stellar wallet (Varial, xBull, LOBSTR…), get test funds, lend USDC, or ask the
// issuer for approval and borrow USDC against the bond. Every action is a real testnet
// transaction that Blend first runs as a pre-flight check, so a refusal is explained
// before the wallet ever asks for a signature.
import { MARKETS, Market, D, snapshot, statusName, Snapshot } from "../lib/chain";
import { layout, link, usd, short, reveal } from "../lib/layout";
import * as U from "../lib/userflow";
import { connect, reconnect, disconnect, walletSigner, walletName } from "../lib/wallet";

const page = layout("account.html");
const want = new URLSearchParams(location.search).get("m");
const M: Market = MARKETS.find((m) => m.code === want) ?? MARKETS[0];
const ref = { code: M.code, pool: M.pool, rwa: M.rwa, rwa_asset: M.rwa_asset, usdc: D.usdc, nav_oracle: M.nav_oracle };
const issuerName = M.name;

interface State {
  addr: string | null;
  snap: Snapshot | null;
  acct: U.AccountState | null;
  pos: U.Positions | null;
  quote: U.Quote | null;
  busy: string | null; // label of the action in progress
  msg: { kind: "ok" | "bad" | "info"; html: string } | null;
  pending: string[]; // investors waiting for the issuer
  holders: Holder[]; // every account with a trustline to the bond, from Horizon
  lastStatus: number | null;
  deskOpen: boolean;
  checking: boolean; // reading a saved wallet connection
  redrawPending: boolean; // fresh data arrived while the user was typing
}
const S: State = { addr: null, snap: null, acct: null, pos: null, quote: null, busy: null, msg: null, pending: [], holders: [], lastStatus: null, deskOpen: location.hash === "#desk", redrawPending: false, checking: true };

interface Holder { id: string; balance: number; authorized: boolean }
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
/** Names for the project's own accounts, so the issuer can tell them from investors. */
const KNOWN: Record<string, string> = { [M.borrower]: "demo borrower", [M.lender]: "demo lender", [D.liquidator]: "approved liquidator", [D.operator]: "operator" };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** A balance exactly as held (up to 7 decimals), so "use that amount" always works. */
const exact = (n: number) => n.toFixed(7).replace(/0+$/, "").replace(/\.$/, "");
const fmt = (n: number, d = 2) => n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

// ---------- the user's position, in plain numbers ----------

interface View {
  lent: number; // USDC supplied (earning)
  collateral: number; // bond units posted
  debt: number; // USDC owed
  limit: number; // USDC that the collateral can carry
  health: number | null; // > 1 is safe
  priced: boolean; // both prices present: without them Blend can't value the loan
}
function view(p: U.Positions | null, s: Snapshot): View {
  const g = (m: Record<string, bigint> | undefined, i: number) => Number(m?.[String(i)] ?? 0n) / 1e7;
  const priced = !!(s.rwaPrice && s.usdcPrice);
  const nav = s.rwaPrice ? Number(s.rwaPrice.price) / 1e7 : 0;
  const pu = s.usdcPrice ? Number(s.usdcPrice.price) / 1e7 : 1;
  const lent = g(p?.supply, s.usdc.index) * s.usdc.bRate;
  const collateral = g(p?.collateral, s.rwa.index) * s.rwa.bRate;
  const debt = g(p?.liabilities, s.usdc.index) * s.usdc.dRate;
  const limit = (collateral * nav * s.rwa.cFactor * s.usdc.lFactor) / pu;
  return { lent, collateral, debt, limit: priced ? limit : 0, health: debt > 0 && priced ? limit / debt : null, priced };
}
const healthText = (h: number | null) =>
  h === null ? `<span class="pill ok">No loan</span>` : h >= 1.2 ? `<span class="pill ok">Healthy · ${fmt(h)}</span>` : h >= 1 ? `<span class="pill warn">Close to the limit · ${fmt(h)}</span>` : `<span class="pill bad">Can be liquidated · ${fmt(h)}</span>`;

// ---------- pool status in plain words ----------

function poolBanner(s: Snapshot): string {
  const st = s.status;
  if (st <= 1)
    return `<div class="banner ok"><b>Pool open.</b> RWA Guard checked the issuer's ${M.code} state on-chain: not frozen, nothing clawed back, NAV fresh (risk ${s.risk.score}/100). Lending and borrowing work.</div>`;
  const why = s.risk.frozen
    ? `the issuer froze the ${M.code} held by the pool`
    : Number(s.risk.shortfall) > 0
      ? `${M.code} the pool should hold is missing (clawed back)`
      : s.risk.nav_stale
        ? `the issuer's NAV is out of date`
        : `the risk score is ${s.risk.score}/100`;
  if (st <= 3)
    return `<div class="banner warn"><b>Pool on ice: no new borrowing.</b> RWA Guard paused it because ${why}. You can still lend, repay and withdraw.</div>`;
  return `<div class="banner bad"><b>Pool frozen by RWA Guard.</b> Because ${why}, no one can lend or borrow until the issuer fixes it. You can still repay and withdraw. This protects lenders from loans backed by collateral that can't be sold.</div>`;
}

// ---------- transactions this browser sent ----------

interface Sent { at: number; label: string; hash: string; market: string }
const txKey = () => `rwaguard.tx.${S.addr}`;
const history = (): Sent[] => JSON.parse(localStorage.getItem(txKey()) ?? "[]");
function remember(label: string, hash: string) {
  localStorage.setItem(txKey(), JSON.stringify([{ at: Date.now(), label, hash, market: M.code }, ...history()].slice(0, 30)));
}

// ---------- rendering ----------

const tabs = MARKETS.map((m) => `<a class="tab ${m.code === M.code ? "on" : ""}" href="?m=${m.code}">${m.code}</a>`).join("");

function draw() {
  // keep what the user typed across re-renders
  const keep: Record<string, string> = {};
  page.querySelectorAll<HTMLInputElement>("input[id]").forEach((i) => (keep[i.id] = i.value));
  const focus = (document.activeElement as HTMLElement | null)?.id;
  const y = window.scrollY;
  S.redrawPending = false;
  const previews: Record<string, [string, string]> = {};
  page.querySelectorAll<HTMLElement>(".preview[id]").forEach((p) => (previews[p.id] = [p.className, p.innerHTML]));

  page.innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Lend &amp; borrow · Stellar testnet</div>
    <h1>${M.code}: ${esc(M.name)}</h1>
    <p class="lede" style="margin:0">Lend test USDC to the pool, or borrow USDC against the bond. Your wallet signs every step;
    Blend checks each one first and RWA Guard keeps the pool safe.</p>
    <div class="tabs" style="margin-top:12px">${tabs}</div></div>
    <div class="acct-who">${S.addr ? `<span class="pill ok">${short(S.addr)}</span> <button class="btn ghost sm" data-act="disconnect">Disconnect</button>` : ""}</div>
  </div>
  ${S.snap ? poolBanner(S.snap) : `<div class="loading">Reading the pool…</div>`}
  ${S.msg ? `<div class="banner ${S.msg.kind === "ok" ? "ok" : S.msg.kind === "bad" ? "bad" : "info"}" id="msg">${S.msg.html}</div>` : ""}
  ${S.addr ? connected() : notConnected()}
  ${issuerDesk()}`;

  page.querySelectorAll<HTMLInputElement>("input[id]").forEach((i) => {
    if (keep[i.id] !== undefined) i.value = keep[i.id];
  });
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  window.scrollTo(0, y);
  for (const [id, [cls, html]] of Object.entries(previews)) {
    const el = document.getElementById(id);
    if (el) Object.assign(el, { className: cls, innerHTML: html });
  }
  page.querySelectorAll<HTMLButtonElement>("button[data-act]").forEach((b) => {
    b.disabled = !!S.busy && b.dataset.act !== "disconnect";
    b.onclick = () => act(b.dataset.act!);
  });
  page.querySelectorAll<HTMLInputElement>("input[data-preview]").forEach((i) => (i.oninput = () => schedulePreview(i)));
  const desk = document.getElementById("desk") as HTMLDetailsElement | null;
  if (desk) desk.ontoggle = () => (S.deskOpen = desk.open);
  const x = document.getElementById("xlm") as HTMLInputElement | null;
  if (x) x.oninput = () => scheduleQuote();
}

function notConnected(): string {
  return `
  <div class="grid g2 section">
    <div class="card"><h2>Connect your wallet</h2>
      <p>Use a Stellar wallet: <b>Varial</b> (formerly Freighter), xBull, LOBSTR, Albedo, Hana or Rabet. MetaMask isn't listed: its Stellar support works on mainnet only, and this app runs on testnet.
      The site never sees your secret key: your wallet shows each transaction and you approve it there.</p>
      ${S.checking
        ? `<p class="muted">Checking for a saved connection…</p>`
        : `<p><button class="btn primary" data-act="connect">Connect a wallet <span class="arr">→</span></button></p>
           <p class="small muted">The list shows which wallets this browser has, with install links for the rest.
           Set your wallet to <b>Testnet</b> before you sign.</p>`}</div>
    <div class="card"><h2>What happens next</h2>
      <ol class="acct-steps">
        <li><b>Get test money.</b> Free test XLM from Stellar's Friendbot, then swap some for test USDC on the Stellar DEX.</li>
        <li><b>Lend</b> USDC to the pool and earn interest${S.snap ? `, ${pct(S.snap.usdc.supplyApr)} a year right now` : ""}. Anyone can do this.</li>
        <li><b>Borrow</b> USDC against ${M.code}${S.snap ? ` at ${pct(S.snap.usdc.borrowApr)} a year right now` : ""}. ${M.code} is a regulated bond, so its issuer must approve your account first.</li>
        <li><b>Stay safe.</b> If the issuer freezes or claws back the bond, RWA Guard pauses the pool within seconds.</li>
      </ol>
      <p class="small muted">Testnet only: nothing here has real value.</p></div>
  </div>`;
}

function check(done: boolean, title: string, body: string) {
  return `<li class="${done ? "done" : ""}"><i>${done ? "✓" : ""}</i><div><b>${title}</b><div class="small">${body}</div></div></li>`;
}

function connected(): string {
  const a = S.acct;
  const s = S.snap;
  if (!a || !s) return `<div class="loading section">Reading your account…</div>`;
  const v = view(S.pos, s);
  const rwa = a.rwa;
  const approval = !rwa.trusted
    ? `Needed to borrow. <button class="btn ghost sm" data-act="trust">Request approval</button>`
    : !rwa.authorized
      ? `⏳ Waiting for the ${M.code} issuer to approve. Your request is on-chain; once they approve, ${M.code} can move to and from your account.`
      : `Approved. You hold ${fmt(rwa.balance)} ${M.code}.`;

  const steps = `
  <div class="card section"><h2>Getting started</h2><ol class="checks">
    ${check(a.exists, "Step 1 · Testnet account", a.exists ? `${fmt(a.xlm)} test XLM` : `<button class="btn ghost sm" data-act="fund">Fund with Friendbot (10,000 test XLM)</button>`)}
    ${check(a.usdc.balance > 0, "Step 2 · Test USDC", `${exact(a.usdc.balance)} USDC in your wallet. Swap test XLM on the Stellar DEX
      (it holds little test USDC, so 1,000 XLM buys only about 2 USDC; that is enough to try lending):
      <span class="acct-row"><input id="xlm" type="number" min="1" step="100" placeholder="XLM" value="1000"> XLM
      <span id="quote" class="muted">${S.quote ? `≈ ${fmt(S.quote.usdc, 4)} USDC` : ""}</span>
      <button class="btn ghost sm" data-act="buy" ${a.exists ? "" : "disabled"}>Swap for USDC</button></span>`)}
    ${check(rwa.authorized, `Step 3 · Approved to hold ${M.code}`, approval)}
  </ol></div>`;

  const lend = `
  <div class="card"><h2>Lend USDC</h2>
    <dl class="kv"><dt>In your wallet</dt><dd>${exact(a.usdc.balance)} USDC</dd>
      <dt>Lent to the pool</dt><dd><b>${fmt(v.lent, 4)} USDC</b></dd>
      <dt>Supply rate</dt><dd>${pct(s.usdc.supplyApr)} a year now${v.lent > 0 ? ` <span class="muted small">≈ ${fmt(v.lent * s.usdc.supplyApr)} USDC a year on your ${fmt(v.lent)}</span>` : ""}</dd>
      <dt>Pool cash</dt><dd>${fmt(Math.max(0, s.usdc.supplied - s.usdc.borrowed))} USDC <span class="muted small">free to withdraw now; the rest is lent out</span></dd></dl>
    <div class="acct-row"><input id="lendAmt" data-preview="supply" type="number" min="0" step="any" placeholder="USDC">
      <button class="btn ghost sm" data-act="maxLend" ${a.usdc.balance > 0 ? "" : "disabled"}>Max</button>
      <button class="btn primary sm" data-act="supply">Lend</button>
      <button class="btn ghost sm" data-act="withdraw">Withdraw</button>
      <button class="btn ghost sm" data-act="withdrawAll" ${v.lent > 0 ? "" : "disabled"}>Withdraw all</button></div>
    <p class="preview small" id="pv-lendAmt"></p>
  </div>`;

  const borrow = `
  <div class="card"><h2>Borrow against ${M.code}</h2>
    <dl class="kv"><dt>${M.code} in wallet</dt><dd>${fmt(rwa.balance)}</dd>
      <dt>Posted as collateral</dt><dd>${fmt(v.collateral)} ${M.code}</dd>
      <dt>You owe</dt><dd><b>${fmt(v.debt, 4)} USDC</b></dd>
      <dt>Borrow limit</dt><dd>${v.priced ? `${fmt(v.limit)} USDC` : "no price right now"} <span class="muted small">${M.code} × NAV × ${Math.round(s.rwa.cFactor * 100)}% × ${Math.round(s.usdc.lFactor * 100)}%</span></dd>
      <dt>Health</dt><dd>${v.priced || v.debt === 0 ? healthText(v.health) : `<span class="pill warn">No price: Blend can't value this loan right now</span>`}</dd>
      <dt>Borrow rate</dt><dd>${pct(s.usdc.borrowApr)} a year now${v.debt > 0 ? ` <span class="muted small">≈ ${fmt(v.debt * s.usdc.borrowApr)} USDC a year on your loan</span>` : ""}</dd>
      ${v.debt > 0 && v.limit > 0 && s.rwaPrice ? `<dt>Liquidation at</dt><dd>NAV below $${fmt((Number(s.rwaPrice.price) / 1e7) * (v.debt / v.limit), 4)} <span class="muted small">today $${fmt(Number(s.rwaPrice.price) / 1e7, 4)}</span></dd>` : ""}</dl>
    ${v.debt > 0 && v.priced ? `<div class="bar"><span style="width:${Math.min(100, (v.debt / Math.max(v.limit, 1e-9)) * 100)}%"></span></div><p class="small muted">${fmt((v.debt / Math.max(v.limit, 1e-9)) * 100, 0)}% of your limit used. Above 100% the loan can be liquidated, and only buyers the issuer approved can take the collateral.</p>` : ""}
    ${rwa.authorized
      ? `<div class="acct-row"><input id="colAmt" data-preview="addCollateral" type="number" min="0" step="1" placeholder="${M.code}">
          <button class="btn ghost sm" data-act="addCollateral">Post collateral</button>
          <button class="btn ghost sm" data-act="removeCollateral">Take back</button></div>
        <p class="preview small" id="pv-colAmt"></p>
        <div class="acct-row"><input id="borAmt" data-preview="borrow" type="number" min="0" step="1" placeholder="USDC">
          <button class="btn primary sm" data-act="borrow">Borrow</button>
          <button class="btn ghost sm" data-act="repay">Repay</button>
          <button class="btn ghost sm" data-act="repayAll" ${v.debt > 0 ? "" : "disabled"}>Repay all</button></div>
        <p class="preview small" id="pv-borAmt"></p>`
      : rwa.trusted
        ? `<p class="muted">Your approval request is waiting for the ${M.code} issuer (Getting started, step 3). Once they approve, you can post ${M.code} and borrow here.</p>`
        : `<p class="muted">Borrowing needs ${M.code}, and only accounts the issuer approved can hold it. Use <b>Request approval</b> in Getting started, step 3.</p>`}
  </div>`;

  const h = history().filter((x) => x.market === M.code);
  const txs = `
  <div class="card section"><h2>Your transactions</h2>
    ${h.length ? `<table><tbody>${h.map((x) => `<tr><td>${new Date(x.at).toLocaleString()}</td><td>${esc(x.label)}</td><td class="num">${link("tx", x.hash, x.hash.slice(0, 10) + "…")}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">None yet from this browser. Everything you sign shows up here with a link to the explorer.</p>`}
    <p class="small muted">${link("account", S.addr!, "Your account on stellar.expert")} ·
      <button class="linkbtn" data-act="alerts">${typeof Notification !== "undefined" && Notification.permission === "granted" ? "Browser alerts on" : "Alert me if the pool is paused"}</button></p>
  </div>`;

  return `${steps}<div class="grid g2 section">${lend}${borrow}</div>${txs}`;
}

function issuerDesk(): string {
  return `
  <details class="card section" id="desk" ${S.deskOpen ? "open" : ""}><summary><span class="chev">▸</span> <b>Issuer desk</b> <span class="muted small">· ${S.pending.length} waiting for approval</span></summary>
    <p class="small">A regulated bond can only sit in approved accounts. A request is a trustline that the issuer hasn't authorized yet,
    read live from Horizon. The issuer approves with their own key, which never touches this site:</p>
    ${S.pending.length ? `<table><tbody>${S.pending.map((a) => `<tr><td>${link("account", a, short(a))}</td><td><code class="cmd">bash scripts/issuer.sh ${M.code} approve ${a} 100</code></td></tr>`).join("")}</tbody></table>` : `<p class="muted small">No pending requests.</p>`}
    <p class="small muted">The optional last number is the bond allocation the issuer sends after approval, in whole tokens (100 = 100 ${M.code}).</p>
    <h3 style="margin-top:18px">Holders</h3>
    <p class="small">Every account that can hold ${M.code}, read from Horizon. The issuer can freeze any of them, or claw tokens back, and RWA Guard reacts if it touches the pool's own ${M.code}.</p>
    ${holdersTable()}
  </details>`;
}

function holdersTable(): string {
  const rows = S.holders.filter((h) => h.authorized || h.balance > 0);
  if (!rows.length) return `<p class="muted small">No holders yet.</p>`;
  return `<table class="stack"><thead><tr><th>Account</th><th class="num">${M.code}</th><th>State</th><th>Issuer command</th></tr></thead><tbody>${rows
    .map(
      (h) => `<tr><td data-l="Account"><span class="nowrap">${link("account", h.id, short(h.id))}</span>${KNOWN[h.id] ? ` <span class="muted small">${KNOWN[h.id]}</span>` : ""}</td>
      <td class="num" data-l="${M.code}">${fmt(h.balance)}</td>
      <td data-l="State">${h.authorized ? `<span class="pill ok">approved</span>` : `<span class="pill bad">frozen</span>`}</td>
      <td data-l="Command"><code class="small cmd">bash scripts/issuer.sh ${M.code} ${h.authorized ? "freeze-holder" : "unfreeze-holder"} ${h.id}</code></td></tr>`,
    )
    .join("")}</tbody></table>`;
}

/** The network fee, with a warning when it is high (the first position in a pool pays storage rent). */
function feeText(fee: number) {
  return fee >= 5
    ? `<span class="warn-text">Network fee ≈ ${fmt(fee, fee < 10 ? 2 : 0)} XLM: high, because it includes storage rent for creating your position in this pool. Later changes to it cost much less.</span>`
    : `Network fee ≈ ${fmt(fee, 4)} XLM`;
}

/** What the wallet is missing for this request, in plain words, before asking Blend. */
function shortOf(type: U.ReqType, n: number): string | null {
  const a = S.acct;
  if (!a) return null;
  if (type === "supply" || type === "repay") {
    if (!a.usdc.trusted || a.usdc.balance <= 0)
      return "You have no test USDC yet. Get some first: Getting started, step 2, swaps test XLM for USDC.";
    if (a.usdc.balance < n) return `You have ${exact(a.usdc.balance)} USDC in your wallet; use Max or a smaller amount.`;
  }
  if (type === "addCollateral") {
    if (!a.rwa.authorized) return `${M.code} needs the issuer's approval first (Getting started, step 3).`;
    if (a.rwa.balance < n) return `You have ${exact(a.rwa.balance)} ${M.code} in your wallet; try that amount or less.`;
  }
  return null;
}

// ---------- live preview: Blend runs the request without anyone signing ----------

const timers: Record<string, number> = {};
function schedulePreview(i: HTMLInputElement) {
  clearTimeout(timers[i.id]);
  timers[i.id] = window.setTimeout(() => preview(i), 450);
}
async function preview(i: HTMLInputElement) {
  const out = document.getElementById(`pv-${i.id}`);
  const n = Number(i.value);
  if (!out || !S.addr || !S.snap) return;
  if (!(n > 0)) return void (out.innerHTML = "");
  const type = i.dataset.preview as U.ReqType;
  const short = shortOf(type, n);
  if (short) {
    out.className = "preview small bad";
    return void (out.textContent = `✗ ${short}`);
  }
  out.className = "preview small";
  out.textContent = "Asking Blend…";
  const r = await U.preflight(S.addr, ref, [req(type, n)]).catch((e) => ({ ok: false as const, reason: String(e?.message ?? e) }));
  if (Number(i.value) !== n) return; // the user kept typing
  if (r.ok) {
    const v = view(r.after, S.snap);
    out.className = "preview small ok";
    out.innerHTML = `✓ Blend would accept. After this: lent ${fmt(v.lent)} USDC · collateral ${fmt(v.collateral)} ${M.code} · owe ${fmt(v.debt)} USDC · health ${v.health === null ? "no loan" : fmt(v.health)}<br>${feeText(r.fee)}`;
  } else {
    out.className = "preview small bad";
    out.textContent = `✗ ${r.reason}`;
  }
}

let quoteTimer = 0;
function scheduleQuote() {
  clearTimeout(quoteTimer);
  quoteTimer = window.setTimeout(async () => {
    const n = Number((document.getElementById("xlm") as HTMLInputElement)?.value);
    S.quote = n > 0 ? await U.quoteUsdc(n).catch(() => null) : null;
    const q = document.getElementById("quote");
    if (q) q.textContent = S.quote ? `≈ ${fmt(S.quote.usdc, 4)} USDC` : n > 0 ? "no route on the DEX right now" : "";
  }, 450);
}

// ---------- actions ----------

function req(type: U.ReqType, n: number): U.PoolRequest {
  const asset = type === "addCollateral" || type === "removeCollateral" ? M.rwa : D.usdc;
  return { type, asset, amount: U.toUnits(n) };
}
const amount = (id: string) => {
  const n = Number((document.getElementById(id) as HTMLInputElement | null)?.value);
  if (!(n > 0)) throw new Error("Enter an amount first.");
  return n;
};

const LABEL: Record<string, string> = {
  supply: "Lend", withdraw: "Withdraw", addCollateral: "Post collateral", removeCollateral: "Take back collateral", borrow: "Borrow", repay: "Repay",
};

async function pool(type: U.ReqType, n: number, label: string) {
  const r = await U.preflight(S.addr!, ref, [req(type, n)]);
  if (!r.ok) throw new Error(r.reason); // explained before any wallet prompt
  say("info", `Blend accepts. Approve <b>${esc(label)}</b> in ${esc(walletName())}… ${feeText(r.fee)}`);
  const hash = await U.submitToPool(S.addr!, ref, [req(type, n)], walletSigner(S.addr!));
  remember(label, hash);
  return hash;
}

async function act(what: string) {
  if (what === "disconnect") {
    disconnect();
    Object.assign(S, { addr: null, acct: null, pos: null, msg: null });
    return draw();
  }
  if (what === "maxLend") {
    const i = document.getElementById("lendAmt") as HTMLInputElement | null;
    if (i && S.acct) {
      i.value = exact(S.acct.usdc.balance);
      preview(i);
    }
    return;
  }
  if (what === "alerts") {
    if (typeof Notification !== "undefined") await Notification.requestPermission();
    return draw();
  }
  if (S.busy) return;
  S.busy = what;
  draw();
  try {
    let hash: string | undefined;
    let done = "";
    const sign = () => walletSigner(S.addr!);
    switch (what) {
      case "connect":
        S.addr = await connect();
        done = "Connected.";
        break;
      case "fund":
        await U.fundWithFriendbot(S.addr!);
        done = "Friendbot sent you 10,000 test XLM.";
        break;
      case "buy": {
        const n = amount("xlm");
        if (n > (S.acct?.xlm ?? 0) - 5) throw new Error("Keep at least 5 XLM for fees and reserves: try a smaller amount.");
        const q = await U.quoteUsdc(n);
        if (!q) throw new Error("No route from XLM to USDC on the testnet DEX right now. Try a smaller amount.");
        say("info", `Swapping ${fmt(n, 0)} XLM for about ${fmt(q.usdc, 4)} USDC. Approve in ${esc(walletName())}…`);
        hash = await U.buyUsdc(S.addr!, n, q, !!S.acct?.usdc.trusted, sign());
        remember(`Swapped ${n} XLM for USDC`, hash);
        done = "USDC is in your wallet.";
        break;
      }
      case "trust":
        say("info", `Adding a ${M.code} trustline: this is your approval request. Approve in ${esc(walletName())}…`);
        hash = await U.addTrustline(S.addr!, U.classicAsset(M.rwa_asset), sign());
        remember(`Requested approval to hold ${M.code}`, hash);
        done = `Request sent. The issuer sees it in the Issuer desk below and approves it with their own key.`;
        break;
      case "supply": case "withdraw": case "addCollateral": case "removeCollateral": case "borrow": case "repay": {
        const id = what === "supply" || what === "withdraw" ? "lendAmt" : what.includes("ollateral") ? "colAmt" : "borAmt";
        const n = amount(id);
        const short = shortOf(what as U.ReqType, n);
        if (short) throw new Error(short);
        hash = await pool(what as U.ReqType, n, `${LABEL[what]} ${fmt(n)} ${id === "colAmt" ? M.code : "USDC"}`);
        done = `${LABEL[what]}: done.`;
        break;
      }
      case "withdrawAll": {
        const v = view(S.pos, S.snap!);
        hash = await pool("withdraw", v.lent * 1.001 + 0.0001, "Withdraw all USDC"); // Blend caps at the balance
        done = "Withdrew everything you lent.";
        break;
      }
      case "repayAll": {
        const v = view(S.pos, S.snap!);
        hash = await pool("repay", v.debt * 1.001 + 0.0001, "Repay the whole loan"); // Blend refunds any excess
        done = "Loan repaid.";
        break;
      }
    }
    S.busy = null;
    say("ok", `${done}${hash ? ` ${link("tx", hash, "View transaction ↗")}` : ""}`);
    await refresh().catch(() => {}); // the transaction succeeded; a failed re-read is retried by the 20 s refresh
    page.querySelectorAll<HTMLInputElement>("input[data-preview]").forEach((i) => i.value && preview(i));
  } catch (e: any) {
    S.busy = null;
    if (e?.cancelled) {
      S.msg = null; // the user closed the wallet picker: nothing went wrong
      return draw();
    }
    say("bad", esc(String(e?.message ?? e)));
  }
}

function say(kind: "ok" | "bad" | "info", html: string) {
  S.msg = { kind, html };
  draw();
}

// ---------- data ----------

async function loadPending() {
  const [code, issuer] = M.rwa_asset.split(":");
  const r = await fetch(`${U.HORIZON_URL}/accounts?asset=${code}:${issuer}&limit=200`).then((x) => x.json());
  S.holders = r._embedded.records.flatMap((a: any) => {
    const b = a.balances.find((x: any) => x.asset_code === code && x.asset_issuer === issuer);
    return b ? [{ id: a.id, balance: Number(b.balance), authorized: b.is_authorized === true }] : [];
  });
  // A request is a trustline the issuer never approved: not authorized and nothing in it yet.
  S.pending = S.holders.filter((h) => !h.authorized && h.balance === 0).map((h) => h.id);
}

// One read at a time, so an older result never draws over a newer one. A call made while a read runs
// queues one more read after it (which sees any wallet connected meanwhile); further calls share that one.
let reads: Promise<void> = Promise.resolve();
let queued = false;
function refresh(): Promise<void> {
  if (queued) return reads;
  queued = true;
  reads = reads.catch(() => {}).then(() => {
    queued = false;
    return readAll();
  });
  return reads;
}
async function readAll() {
  const [snap] = await Promise.all([snapshot(M), loadPending().catch(() => {})]);
  if (S.lastStatus !== null && snap.status !== S.lastStatus) {
    const text = `${M.code} pool is now ${statusName(snap.status)} (was ${statusName(S.lastStatus)}).`;
    say(snap.status <= 1 ? "ok" : "bad", `<b>Pool status changed:</b> ${text}`);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("RWA Guard", { body: text });
  }
  S.lastStatus = snap.status;
  S.snap = snap;
  if (S.addr) {
    const [acct, pos] = await Promise.all([U.accountState(S.addr, ref), U.positionsOf(S.addr, M.pool).catch(() => undefined)]);
    S.acct = acct;
    if (pos !== undefined) S.pos = pos; // one failed read keeps the last position rather than showing "no loan"
  }
  if (!S.busy) calmDraw();
}

/** Redraw for background refreshes, but never while the user is typing in an amount box
 * (the next refresh, or the user's own action, redraws instead). */
function calmDraw() {
  const a = document.activeElement;
  if (a instanceof HTMLInputElement && page.contains(a)) S.redrawPending = true;
  else draw();
}

draw();
reveal();
(async () => {
  // Pool data and the wallet check run side by side, so neither waits for the other.
  const pool = refresh().catch((e) => say("bad", `Could not read testnet: ${esc(String(e?.message ?? e))}. Try reloading.`));
  S.addr = await reconnect().catch(() => null);
  S.checking = false;
  if (S.addr) await refresh().catch(() => {});
  else if (!S.busy) draw();
  await pool;
  scheduleQuote();
  setInterval(() => refresh().catch(() => {}), 20_000);
})();
