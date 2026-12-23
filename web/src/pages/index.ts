import { MARKETS, snapshot, statusName, Snapshot, EXPLORER } from "../lib/chain";
import { layout, reveal, usd, ago, short } from "../lib/layout";
import { guardRings, funnel } from "../lib/fx";
import watcherLog from "../../../deployments/runs/watcher-log.jsonl?raw";

// The watcher's real reactions on testnet (written by watcher/watcher.mjs).
const reactions = watcherLog
  .trim()
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l) as { market: string; trigger: string; trigger_tx: string; sync_tx: string; status_before: number; status_after: number; latency_s: number })
  .filter((r) => typeof r.latency_s === "number" && r.status_before !== r.status_after);
const fastest = reactions.length ? Math.min(...reactions.map((r) => r.latency_s)) : null;
const slowest = reactions.length ? Math.max(...reactions.map((r) => r.latency_s)) : null;
/** The watcher's measured reaction range, e.g. "5–10 s" (one to two ledgers). */
const range = fastest === null ? null : fastest === slowest ? `${fastest} s` : `${fastest}–${slowest} s`;
const tx = (h: string, t = `${h.slice(0, 8)}…`) => `<a class="mono" href="${EXPLORER}/tx/${h}" target="_blank" rel="noopener">${t} ↗</a>`;

const ICON = {
  freeze: `<svg viewBox="0 0 120 120" fill="none" stroke="#0b0b0c" stroke-width="1.5"><path d="M60 14 96 28v28c0 22-15 39-36 46-21-7-36-24-36-46V28l36-14Z" fill="#fff"/><path d="M60 24 86 34v22c0 16-11 29-26 34-15-5-26-18-26-34V34l26-10Z" fill="#e9e9e6" stroke="none"/><rect x="47" y="54" width="26" height="20" rx="2" fill="#0b0b0c"/><path d="M52 54v-6a8 8 0 0 1 16 0v6"/><circle cx="60" cy="63" r="2.5" fill="#fff" stroke="none"/></svg>`,
  clawback: `<svg viewBox="0 0 120 120" fill="none" stroke="#0b0b0c" stroke-width="1.5"><rect x="18" y="30" width="84" height="62" rx="3" fill="#fff"/><path d="M18 44h84"/>${[0, 1, 2, 3, 4]
    .map((i) => `<rect x="${28 + i * 14}" y="${80 - [26, 20, 30, 14, 8][i]}" width="8" height="${[26, 20, 30, 14, 8][i]}" fill="${i > 2 ? "#cfcfcb" : "#0b0b0c"}" stroke="none"/>`)
    .join("")}<path d="M88 56 98 66M98 56 88 66" stroke-width="2"/></svg>`,
  nav: `<svg viewBox="0 0 120 120" fill="none" stroke="#0b0b0c" stroke-width="1.5"><circle cx="60" cy="60" r="38" fill="#fff"/>${Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return `<path d="M${60 + Math.cos(a) * 32} ${60 + Math.sin(a) * 32}L${60 + Math.cos(a) * 36} ${60 + Math.sin(a) * 36}"/>`;
  }).join("")}<path d="M60 60V36M60 60l14 10" stroke-width="2" stroke-linecap="round"/><circle cx="60" cy="60" r="3" fill="#0b0b0c"/><path d="M84 18h20v12H84z" fill="#0b0b0c" stroke="none"/><text x="94" y="27" font-family="monospace" font-size="8" fill="#fff" text-anchor="middle">24h</text></svg>`,
  liquidate: `<svg viewBox="0 0 120 120" fill="none" stroke="#0b0b0c" stroke-width="1.5"><circle cx="30" cy="26" r="9" fill="#fff"/><circle cx="90" cy="26" r="9" fill="#fff"/><rect x="14" y="44" width="32" height="40" rx="2" fill="#fff"/><rect x="74" y="44" width="32" height="40" rx="2" fill="#0b0b0c"/><text x="30" y="69" font-family="monospace" font-size="11" fill="#0b0b0c" text-anchor="middle">LOT</text><path d="M77 64l6 6 12-13" stroke="#fff" stroke-width="2"/><path d="M50 64h20" stroke-dasharray="3 3"/><path d="M66 60l4 4-4 4"/><circle cx="60" cy="100" r="5" fill="#fff"/></svg>`,
};

const page = layout("index.html", true);
page.innerHTML = `
  <section class="hero">
    <canvas id="rings" aria-hidden="true"></canvas>
    <div class="wrap">
      <div class="eyebrow">Risk controls for tokenized credit on Stellar</div>
      <h1 class="display">The guard for<br><span class="rot"><span id="rot">regulated collateral</span></span></h1>
      <div class="hero-foot">
        <p class="lede">Lend against real-world assets on Blend without trusting that the issuer won't freeze or claw
        them back. RWA Guard reads the issuer's actions on-chain and switches the pool in seconds.</p>
        <div class="cta">
          <a class="btn primary" href="./dashboard.html">Open live dashboard <span class="arr">→</span></a>
          <a class="btn ghost" href="./how.html">How it works</a>
        </div>
      </div>
    </div>
    <div class="ticker" aria-label="Live figures"><div class="track" id="ticker"></div></div>
  </section>

  <section class="block"><div class="wrap">
    <div class="block-head reveal">
      <div class="eyebrow">Use cases</div>
      <h2 class="title">Real assets people want to borrow against.<br><span class="soft">Issuers who must keep control.</span></h2>
      <p class="lede" style="margin-top:24px">Regulated assets on Stellar are issued with the power to approve holders, freeze and claw back,
      because the law requires it. Holders still want cash without selling. RWA Guard lets lenders say yes to both.</p>
    </div>
    <div class="uc reveal">
      ${[
        ["Live: DELI26", "Small-business bonds", "A neighbourhood deli raises $100,000 by selling a revenue bond to its community. Bondholders borrow USDC against their bonds instead of waiting for 2027."],
        ["Asset class", "Tokenized funds and treasuries", "Holders of tokenized money-market or treasury funds borrow stablecoins for short-term cash instead of redeeming. The fund must still freeze accounts that fail KYC."],
        ["Asset class", "Invoices and trade finance", "A supplier holding a tokenized invoice borrows against it today. If the invoice turns out to be fraudulent, the issuer claws it back, and lenders aren't left holding nothing."],
        ["Asset class", "Real estate and private credit", "Fractional property or loan notes can only be held by approved investors. When a loan goes bad, the collateral has to go to an approved buyer, never to whoever bids."],
      ]
        .map(([tag, t, d]) => `<div class="uc-card"><span class="tag ${tag.startsWith("Live") ? "live" : ""}">${tag}</span><h4>${t}</h4><p>${d}</p></div>`)
        .join("")}
    </div>

    <div class="story reveal">
      <div class="block-head" style="margin:96px 0 40px">
        <div class="eyebrow">The DELI26 story, on testnet</div>
        <h2 class="title">What happens to the money,<br><span class="soft">step by step.</span></h2>
      </div>
      <ol class="timeline">
        ${[
          ["Issue", "Corner Deli LLC (a sample issuer, not a real company) issues 100,000 <b>DELI26</b>: a revenue bond at $1.00, 7.6% coupon, maturing 2027-06-30. Only accounts the deli approves can hold it.", ""],
          ["Borrow", "A bondholder posts 1,000 DELI26 ($1,000) as collateral on Blend and borrows <b>400 USDC</b> from lenders. Their limit is about $475: 50% of the bond's value, times the 95% factor Blend applies to USDC debt.", "ed6529cb32bc4c0dcd1a9ee9ecdbfd36540f82969de83c7bba0fd14458a0127a"],
          ["Trouble", "Say a court order forces the deli to <b>freeze</b> the DELI26 held in the lending pool. The collateral can no longer move.", "1712c10951bd6b2e928db9b1d39bd4a5f50000a2475daf12a60b8130434b7c1f"],
          ["Guard", "RWA Guard sees it on-chain and <b>freezes the pool</b>. A new 1 USDC loan, well inside the borrower's limit, is refused. Lenders stop lending against collateral that can't move.", "4238328b49d3bed75834a8097f2b80d7695db46846d5ecdb6f955da326882797"],
          ["Recover", "The issue is resolved and the deli unfreezes. The watcher syncs the guard and the pool <b>reopens by itself</b> about 10 seconds later.", "e434549b7506cac3540a73833c25c0c0b93008012d167344508b9389dfc2ecf1"],
          ["Default", "If a loan does go bad (shown on the DEMO26 test bond), the auction pays out <b>only to a liquidator the issuer approved</b>. It repays most of the debt; any shortfall is booked as bad debt for the pool's backstop to absorb and the bond stays with an approved holder.", "97cfca4b7a3493e9b12aad0d314e672fa36689b18ef230a5d308ef2d9d0cc76d"],
        ]
          .map(([k, d, h], i) => `<li><span class="k">0${i + 1} · ${k}</span><p>${d}</p>${h ? tx(h, `testnet tx ${h.slice(0, 8)}…`) : ""}</li>`)
          .join("")}
      </ol>
      <p class="small muted" style="margin-top:20px">The court order is a hypothetical reason. Every step is a real transaction on Stellar testnet; the
      default uses DEMO26, a test bond that isn't a real business, so DELI26's NAV is never touched.</p>
    </div>
  </div></section>

  <section class="block"><div class="wrap">
    <div class="block-head reveal">
      <div class="eyebrow">Capabilities</div>
      <h2 class="title">Every issuer power, covered.<br><span class="soft">Every issuer action, checked on-chain.</span></h2>
    </div>
    <div class="rows">
      ${[
        ["Freeze detection", "When the issuer de-authorizes the pool's tokens, the guard reads it straight from the Stellar Asset Contract and freezes the pool: no new loans against collateral that can't move.", ICON.freeze],
        ["Clawback shortfall", "The guard compares the pool's real token balance with Blend's books. Any tokens clawed back show up as a shortfall, and the pool freezes until they return.", ICON.clawback],
        ["NAV freshness", "The issuer publishes NAV on-chain. If it's more than 24 hours old, borrowing stops until a fresh price arrives, so no loan is valued at a stale price.", ICON.nav],
        ["Issuer-approved liquidations", "Bad loans are auctioned through Blend, but the guard only lets accounts the issuer has approved take the collateral. Regulated tokens never land with strangers.", ICON.liquidate],
      ]
        .map(
          ([t, d, i], k) => `<div class="row reveal"><div class="n">0${k + 1}</div>
          <div><h4>${t}</h4><p>${d}</p></div><div class="ico">${i}</div></div>`,
        )
        .join("")}
    </div>
  </div></section>

  <section class="block dark"><div class="wrap">
    <div class="block-head reveal">
      <div class="eyebrow">Process</div>
      <h2 class="title">From issuer action<br><span class="soft">to a safe pool in 5–10 seconds.</span></h2>
    </div>
    <div class="steps reveal">
      <div><div class="n">01</div><h4>Issuer acts</h4><p>Freezes, claws back, mints or publishes a NAV, using Stellar's own issuer powers.</p><span class="t">set_authorized · clawback</span></div>
      <div><div class="n">02</div><h4>Watcher sees it</h4><p>Reads every market's events every 5 seconds. Its key has no special role.</p><span class="t">getEvents · 5 s</span></div>
      <div><div class="n">03</div><h4>Guard syncs</h4><p>Reads the asset, the pool's balance and the NAV on-chain, then scores the risk.</p><span class="t"><code>guard.sync()</code></span></div>
      <div><div class="n">04</div><h4>Pool switches</h4><p>As the Blend pool's admin, the guard sets it to active, on ice or frozen.</p><span class="t">${fastest !== null ? `measured: ${range}` : "set_status"}</span></div>
    </div>
  </div></section>

  <section class="block"><div class="wrap split">
    <div class="reveal">
      <div class="eyebrow">Live on testnet</div>
      <h2 class="title">Real contracts.<br>Real issuer powers.</h2>
      <p class="lede" style="margin-top:24px">Two markets run on Blend v2's unchanged code, each with its own regulated asset, NAV oracle,
      pool and guard. Refresh this page and the pool status, prices and NAVs are read again from the chain.</p>
      <div class="bigstats" id="bigstats"></div>
    </div>
    <div class="panel reveal"><div class="panel-h"><span>Contract status</span><span class="live">● read live</span></div>
      <div id="status"><div class="loading" style="padding:20px">Reading the contracts</div></div></div>
  </div></section>

  <section class="block" style="padding-top:0">
    <div class="wrap"><div class="block-head reveal" style="text-align:center;margin-bottom:40px">
      <div class="eyebrow">Built on</div>
      <h2 class="title">The Stellar stack, unchanged</h2>
    </div></div>
    <div class="tiles reveal">
      ${[0, 1]
        .map((r) => {
          const items = r
            ? [["Horizon", "Issuer flags"], ["Comet LP", "Backstop"], ["USDC", "Lending asset"], ["Rust", "Contracts"], ["Stellar Expert", "Every tx linked"], ["Node watcher", "5 s reaction"], ["GitHub Actions", "CI"]]
            : [["Stellar Asset Contract", "Freeze & clawback"], ["Soroban", "Smart contracts"], ["Blend v2", "Lending pools"], ["Reflector + RedStone + Chainlink", "USDC price, 3 oracles"], ["SEP-40", "Oracle interface"], ["Dutch auctions", "Liquidation"], ["Testnet", "Live today"]];
          const tiles = items.map(([b, s]) => `<div class="tile"><b>${b}</b><span>${s}</span></div>`).join("");
          return `<div class="track ${r ? "rev" : ""}">${tiles}${tiles}</div>`;
        })
        .join("")}
    </div>
  </section>

  <section class="block" style="border-top:1px solid var(--line)"><div class="wrap">
    <div class="rulehead"><span>Proven on-chain</span><span id="proofn">01 / 04</span></div>
    <div class="proof reveal">
      <div><blockquote id="quote"></blockquote>
        <div class="who"><div class="av" id="av"></div><div><b id="who"></b><span id="whosub"></span></div></div></div>
      <div><div class="kr"><h3>Key result</h3><div class="v" id="kr"></div><div class="small muted" id="krtx" style="margin-top:8px"></div></div>
        <div class="dotsnav" id="dots"></div></div>
    </div>
  </div></section>

  <section class="block" style="padding-top:40px"><div class="wrap">
    <div class="block-head reveal">
      <div class="eyebrow">Markets</div>
      <h2 class="title">Guarded markets,<br><span class="outline">one script each</span></h2>
    </div>
    <div class="markets reveal" id="markets"><div class="loading">Reading bond terms</div></div>
  </div></section>

  <section class="block" style="padding-top:40px"><div class="wrap">
    <div class="cta-box reveal"><canvas id="funnel" aria-hidden="true"></canvas>
      <div class="in">
        <h2 class="title">Ready to lend against real-world assets?</h2>
        <p class="lede" style="margin-top:20px">Watch both pools live, read every issuer action in the activity feed, or see exactly how the guard decides.</p>
        <div style="display:flex;gap:12px;flex-wrap:wrap">
          <a class="btn primary" href="./dashboard.html">Open dashboard <span class="arr">→</span></a>
          <a class="btn ghost" href="./account.html">Lend &amp; borrow</a>
          <a class="btn ghost" href="./activity.html">See activity</a>
        </div>
        <div class="note">No wallet needed to explore · connect a Stellar wallet (Varial, xBull, LOBSTR…) to lend or borrow · Stellar testnet</div>
      </div>
    </div>
  </div></section>`;

guardRings(document.getElementById("rings") as HTMLCanvasElement);
funnel(document.getElementById("funnel") as HTMLCanvasElement);
reveal();

// ---------- rotating hero word ----------
const words = ["regulated collateral", "frozen assets", "clawbacks", "stale NAVs"];
let wi = 0;
const rot = document.getElementById("rot")!;
setInterval(() => {
  rot.classList.add("out");
  setTimeout(() => {
    wi = (wi + 1) % words.length;
    rot.textContent = words[wi];
    rot.classList.remove("out");
  }, 350);
}, 2600);

// ---------- proof carousel: real transactions from the live runs ----------
const proofs = [
  { q: "The issuer froze its DELI26 in the pool. Five seconds later the watcher had frozen the pool. Nobody called sync by hand.", who: "Watcher", sub: "Watcher run · DELI26 · current guard", kr: "5 s reaction", tx: "4238328b49d3bed75834a8097f2b80d7695db46846d5ecdb6f955da326882797" },
  { q: "While the pool was frozen, a 1 USDC loan well inside the borrower's limit was run against Blend as a simulation and refused: InvalidPoolStatus (#1206). The link is the freeze that caused it; the Dashboard's 'Try a loan' repeats this check live.", who: "Blend pool", sub: "Watcher run · DELI26 · current guard", kr: "Freeze tx", tx: "4238328b49d3bed75834a8097f2b80d7695db46846d5ecdb6f955da326882797" },
  { q: "100 DELI26 clawed out of the pool. The guard saw the gap between Blend's books and the real balance and froze lending.", who: "Guard", sub: "Watcher run · DELI26 · current guard", kr: "10 s reaction", tx: "7ec2a75f7caf4072c88edac567f6a96751117abe9b768920817212aa16bf55b3" },
  { q: "The issuer-approved liquidator took all 200 DEMO26. An account the issuer never approved was refused, a check the Verify page repeats live on every load.", who: "Liquidation", sub: "Liquidation run · DEMO26 test bond · current guard", kr: "200 DEMO26 seized", tx: "97cfca4b7a3493e9b12aad0d314e672fa36689b18ef230a5d308ef2d9d0cc76d" },
];
let pi = 0;
const dots = document.getElementById("dots")!;
dots.innerHTML = proofs.map((_, i) => `<button aria-label="Proof ${i + 1}"></button>`).join("");
function showProof(i: number) {
  pi = i;
  const p = proofs[i];
  const q = document.getElementById("quote")!;
  q.style.opacity = "0";
  setTimeout(() => {
    q.textContent = `"${p.q}"`;
    document.getElementById("who")!.textContent = p.who;
    document.getElementById("whosub")!.textContent = p.sub;
    document.getElementById("av")!.textContent = p.who[0];
    document.getElementById("kr")!.textContent = p.kr;
    document.getElementById("krtx")!.innerHTML = `Transaction ${tx(p.tx)}`;
    document.getElementById("proofn")!.textContent = `0${i + 1} / 0${proofs.length}`;
    q.style.opacity = "1";
  }, 200);
  [...dots.children].forEach((b, k) => b.classList.toggle("on", k === i));
}
let paused = false;
let timer = 0;
const restart = () => {
  clearInterval(timer);
  if (!paused) timer = window.setInterval(() => showProof((pi + 1) % proofs.length), 7000);
};
[...dots.children].forEach((b, i) => b.addEventListener("click", () => (showProof(i), restart())));
const pp = document.createElement("button");
pp.className = "pp";
pp.textContent = "Pause";
pp.setAttribute("aria-label", "Pause the proof carousel");
pp.onclick = () => {
  paused = !paused;
  pp.textContent = paused ? "Play" : "Pause";
  restart();
};
dots.after(pp);
// Reserve the height of the longest quote, so the page below doesn't move between slides.
function lockProofHeight() {
  const q = document.getElementById("quote")!;
  const before = q.textContent;
  q.style.minHeight = "";
  let h = 0;
  for (const p of proofs) {
    q.textContent = `"${p.q}"`;
    h = Math.max(h, q.offsetHeight);
  }
  q.textContent = before;
  q.style.minHeight = `${h}px`;
}
lockProofHeight();
document.fonts?.ready.then(lockProofHeight);
window.addEventListener("resize", lockProofHeight);
showProof(0);
restart();

// ---------- live data: each part is drawn as soon as its market's data arrives ----------
const now = Math.floor(Date.now() / 1000);
const snaps: (Snapshot | undefined)[] = MARKETS.map(() => undefined);
const bad: boolean[] = MARKETS.map(() => false);
let failed = 0;
function drawLive() {
  const got = snaps.filter((x): x is Snapshot => !!x);
  if (!got.length && failed === MARKETS.length) {
    const msg = `<div class="error" style="margin:16px">Could not reach Stellar testnet RPC just now. Reload to read the contracts again.</div>`;
    document.getElementById("ticker")!.innerHTML = `<div class="tick"><span class="l">Live figures unavailable: testnet RPC did not answer</span></div>`;
    document.getElementById("status")!.innerHTML = msg;
    document.getElementById("markets")!.innerHTML = msg;
    return;
  }
  const ticks: [string, string, string][] = [];
  snaps.forEach((s, i) => {
    if (!s) return;
    const c = MARKETS[i].code;
    ticks.push([`$${usd(Number(s.risk.nav) / 1e7)}`, "issuer NAV", c]);
    ticks.push([`${s.risk.score}`, "risk score", c]);
    ticks.push([`${usd(s.usdc.supplied, 0)}`, "USDC supplied", c]);
    ticks.push([`${usd(Math.max(0, s.usdc.borrowed - s.backstopDebt), 2)}`, "USDC lent to borrowers", c]);
    if (s.backstopDebt > 0) ticks.push([`${usd(s.backstopDebt, 2)}`, "bad debt, on the backstop", c]);
  });
  if (range !== null) ticks.push([range, "watcher reaction", `${reactions.length} measured`]);
  ticks.push(["200", "DEMO26 liquidated", "issuer-approved buyer"]);
  if (got[0]?.usdcPrice) ticks.push([`$${usd(Number(got[0].usdcPrice.price) / 1e7, 4)}`, "USDC price", "median of 3 oracles"]);
  const t = ticks.map(([v, l, s]) => `<div class="tick"><span class="v">${v}</span><span class="l">${l}<small>${s}</small></span></div>`).join("");
  document.getElementById("ticker")!.innerHTML = t + t;

  const active = got.filter((s) => s.status <= 1).length;
  document.getElementById("bigstats")!.innerHTML = `
    <div><div class="v">${MARKETS.length}</div><div class="l">Markets guarded</div></div>
    <div><div class="v">${got.length ? `${active}/${got.length}` : "…"}</div><div class="l">Pools active now</div></div>
    <div><div class="v">${range ?? "–"}</div><div class="l">Watcher reaction (${reactions.length} measured)</div></div>`;

  const dot = (st: number) => (st <= 1 ? "ok" : st <= 3 ? "warn" : "bad");
  const rows: string[] = [];
  snaps.forEach((s, i) => {
    const m = MARKETS[i];
    if (!s) {
      rows.push(`<div class="prow"><i class="d ${bad[i] ? "bad" : ""}"></i><div><b>${m.code} pool</b><span>${bad[i] ? "testnet RPC did not answer; reload to retry" : "reading…"}</span></div><div class="r">${bad[i] ? "unread" : "…"}</div></div>`);
      return;
    }
    rows.push(`<a class="prow" href="./dashboard.html?m=${m.code}"><i class="d ${dot(s.status)}"></i><div><b>${m.code} pool</b><span>Blend v2 · ${short(m.pool)}</span></div><div class="r">${statusName(s.status)}</div></a>`);
    rows.push(`<a class="prow" href="${EXPLORER}/contract/${m.guard}" target="_blank" rel="noopener"><i class="d ${s.admin === m.guard ? "ok" : "bad"}"></i><div><b>${m.code} guard</b><span>${s.admin === m.guard ? "is the pool admin" : "not pool admin"}</span></div><div class="r">risk ${s.risk.score}</div></a>`);
  });
  if (got[0]) {
    for (const f of got[0].usdcFeeds)
      rows.push(`<a class="prow" href="${EXPLORER}/contract/${f.contract}" target="_blank" rel="noopener"><i class="d ${f.ok && f.fresh ? "ok" : "bad"}"></i><div><b>${f.name}</b><span>${f.ok ? `USDC $${usd(f.price, 4)}` : "no reading"}</span></div><div class="r">${f.ok ? ago(now - f.timestamp) : "unreadable"}</div></a>`);
    rows.push(`<div class="prow"><i class="d ${got[0].usdcPrice ? "ok" : "bad"}"></i><div><b>USDC price_guard</b><span>median of 3, needs 2 fresh, all within 2%</span></div><div class="r">${got[0].usdcPrice ? "pricing" : "no price"}</div></div>`);
    const kAge = now - Number(got[0].risk.flags.attested_at);
    rows.push(`<div class="prow"><i class="d ${kAge < 13 * 3600 ? "ok" : kAge < 24 * 3600 ? "warn" : "bad"}"></i><div><b>Keeper</b><span>issuer flags attested</span></div><div class="r">${ago(now - Number(got[0].risk.flags.attested_at))}</div></div>`);
  }
  document.getElementById("status")!.innerHTML = rows.join("");

  const cards = snaps.map((s, i) => {
    const m = MARKETS[i];
    if (!s) return `<div class="mk"><div class="n">0${i + 1}</div><h4>${m.code}</h4><div class="sub">${m.name}</div><p class="muted">${bad[i] ? "Could not read the pool just now. Reload to retry." : "Reading the pool…"}</p></div>`;
    const tm = s.terms;
    const demo = m.code === "DEMO26";
    const ltv = s.rwa.cFactor * s.usdc.lFactor * 100;
    return `<div class="mk ${demo ? "feat" : ""}">${demo ? `<span class="badge">LIQUIDATION DEMO</span>` : ""}
      <div class="n">0${i + 1}</div><h4>${m.code}</h4><div class="sub">${m.name}</div>
      <div class="price">$${usd(Number(s.risk.nav) / 1e7)}<small>NAV</small></div>
      <ul>${tm ? `<li>${(tm.coupon_bps / 100).toFixed(1)}% coupon, matures ${new Date(Number(tm.maturity) * 1000).toISOString().slice(0, 10)}</li>
        <li>${(Number(tm.supply) / 1e7).toLocaleString()} tokens at launch</li>` : ""}<li>Borrow up to about ${ltv.toFixed(1)}% of value</li>
        <li>Freeze, clawback and allowlist enabled</li><li>Pool ${statusName(s.status)} · risk ${s.risk.score}/100</li></ul>
      <a class="btn ${demo ? "primary" : "ghost"}" href="./dashboard.html?m=${m.code}">Open ${m.code} <span class="arr">→</span></a></div>`;
  });
  cards.push(`<div class="mk"><div class="n">0${cards.length + 1}</div><h4>Your asset</h4><div class="sub">Any Stellar asset with issuer powers</div>
    <div class="price" style="font-size:40px">1 script</div>
    <ul><li>Regulated asset and its contract</li><li>NAV oracle with the issuer as publisher</li><li>Blend pool with its own backstop</li><li>Guard installed as pool admin</li><li>Picked up by the keeper and watcher</li></ul>
    <a class="btn ghost" href="./how.html#add">How to add one <span class="arr">→</span></a></div>`);
  document.getElementById("markets")!.innerHTML = cards.join("");
  reveal();
}
drawLive();
MARKETS.forEach((m, i) =>
  snapshot(m)
    .then((x) => (snaps[i] = x))
    .catch(() => { bad[i] = true; failed++; })
    .finally(drawLive),
);
