import { Address } from "@stellar/stellar-sdk";
import { D, MARKETS, borrowRate, currentMarket, read, snapshot, statusName, Snapshot } from "../lib/chain";
import { ago, layout, link, num, riskPill, showError, statusPill, usd } from "../lib/layout";
import * as U from "../lib/userflow";

const M = currentMarket();
const page = layout("dashboard.html");
const tabs = MARKETS.map(
  (m) => `<a class="tab ${m.code === M.code ? "on" : ""}" href="?m=${m.code}">${m.code}</a>`,
).join("");
page.innerHTML = `
  <div class="page-head">
    <div><div class="eyebrow">Live market</div><h1>Dashboard</h1>
    <p class="lede" style="margin:0"><strong>${M.code}</strong>, ${M.name}: its lending pool and what its guard sees, read live from testnet.</p>
    <div class="tabs" style="margin-top:12px">${tabs}</div></div>
    <div class="updated" id="updated"></div>
  </div>
  <div id="body"><div class="loading">Reading the contracts…</div></div>
  <div class="grid g2 section">
    <div class="card"><h2>Try a loan, no wallet needed</h2>
      <p class="small">Ask Blend, right now, whether ${M.code}'s demo borrower (${link("account", M.borrower)}, not your account) could borrow more USDC. To try your own loan, use Lend &amp; borrow. Blend runs the request as a
      simulation with the pool's live status, prices and health rules; nothing is signed or sent.</p>
      <div class="acct-row"><input id="tryAmt" type="number" min="0" step="1" value="10" aria-label="USDC to borrow"> USDC
        <button class="btn primary sm" id="tryBtn">Ask Blend</button></div>
      <p class="preview small" id="tryOut"></p></div>
    <div class="card"><h2>Loan calculator</h2>
      <p class="small">Work out a new ${M.code} loan with this pool's live NAV, factors, USDC price and interest rate.</p>
      <div class="acct-row"><input id="calcCol" type="number" min="0" step="1" value="1000" aria-label="${M.code} to post"> ${M.code}
        <input id="calcBor" type="number" min="0" step="1" value="300" aria-label="USDC to borrow"> USDC</div>
      <dl class="kv" id="calcOut"><dt>Status</dt><dd class="muted">Waiting for live data…</dd></dl></div>
  </div>
  <div class="card section"><h2>Terms on this page</h2><dl class="kv gloss">
      <dt>NAV</dt><dd>The bond's value per token, published by its issuer.</dd>
      <dt>Clawback</dt><dd>The issuer taking tokens back out of an account.</dd>
      <dt>On ice</dt><dd>Blend status: no new borrowing; lending, repaying and withdrawing still work.</dd>
      <dt>Frozen</dt><dd>Blend status: no new lending or borrowing; repaying and withdrawing still work.</dd>
      <dt>Health factor</dt><dd>Borrow limit ÷ debt. Below 1.00 the loan can be liquidated.</dd>
      <dt>Backstop</dt><dd>A deposit that absorbs bad debt before lenders do.</dd>
      <dt>Exit liquidity</dt><dd>Whether the bond can be sold on a market. Neither bond has one yet.</dd>
      <dt>Borrow / supply rate</dt><dd>Yearly interest now. Blend sets it from how much of the pool is lent out, so it moves as that changes.</dd>
    </dl></div>`;

function riskParts(s: Snapshot): [string, number, string][] {
  const f = s.risk.flags;
  const max = Number(s.config.max_nav_age);
  const age = Number(s.risk.nav_age);
  return [
    ["Issuer can claw back", f.clawback_enabled ? 25 : 0, "clawback flag on the issuer account"],
    ["Issuer can freeze", f.auth_revocable ? 15 : 0, "revocable flag"],
    ["Authorization required", f.auth_required ? 5 : 0, "only approved holders"],
    [
      "NAV age",
      s.risk.nav_stale ? 40 : Math.floor((age * 15) / max),
      s.risk.nav_stale ? "stale" : `${ago(age)}, up to 15 points over 24 h`,
    ],
    ["Exit liquidity", Math.floor((100 - s.risk.liquidity_score) / 5), `liquidity score ${s.risk.liquidity_score}/100`],
  ];
}

function render(s: Snapshot) {
  const body = document.getElementById("body")!;
  const nav = Number(s.risk.nav) / 1e7;
  const usdcPx = s.usdcPrice ? Number(s.usdcPrice.price) / 1e7 : 0;
  const now = Math.floor(Date.now() / 1000);
  const held = Number(s.poolRwaBalance) / 1e7;
  const expected = s.rwa.supplied - s.rwa.borrowed;
  const h = s.borrower.health;
  const healthCls = h === null ? "ok" : h >= 1.1 ? "ok" : h >= 1 ? "warn" : "bad";
  const parts = riskParts(s);
  const sum = Math.min(100, parts.reduce((a, p) => a + p[1], 0));
  const guardIsAdmin = s.admin === M.guard;

  body.innerHTML = `
    <div class="grid g4">
      <div class="card stat"><h3>Pool status</h3><div>${statusPill(s.status)}</div>
        <div class="s">${
          s.status <= 1 ? "Borrowing and deposits open" : s.status <= 3 ? "Borrowing stopped" : "Borrowing and deposits stopped"
        }</div></div>
      <div class="card stat"><h3>Risk</h3><div>${riskPill(s.risk.score)}</div>
        <div class="s">normal for a regulated bond · on ice at 90, frozen at 100</div></div>
      <div class="card stat"><h3>Asset</h3><div><span class="pill ${s.risk.frozen ? "bad" : "ok"}">${
        s.risk.frozen ? "Frozen by issuer" : "Authorized"
      }</span></div><div class="s">pool's ${M.code} balance on the asset contract</div></div>
      <div class="card stat"><h3>Collateral check</h3><div><span class="pill ${Number(s.risk.shortfall) > 0 ? "bad" : "ok"}">${
        Number(s.risk.shortfall) > 0 ? `Short ${num(Number(s.risk.shortfall) / 1e7, 2)} ${M.code}` : "Fully backed"
      }</span></div><div class="s">${num(held, 2)} held vs ${num(expected, 2)} on Blend's books</div></div>
    </div>

    <div class="grid g2 section" style="margin-top:16px">
      <div class="card">
        <h2>Risk score: ${s.risk.score}</h2>
        <p class="small muted">How much power the issuer has over the collateral. It pauses the pool only at 90 or more; a frozen
        or missing asset freezes it at once. ${
          s.risk.frozen || BigInt(s.risk.shortfall ?? 0) > 0n
            ? `Right now the asset is ${s.risk.frozen ? "frozen by the issuer" : "short"}, so the score is ${s.risk.score}/100 and the pool is paused.`
            : s.risk.score < 90
              ? `So ${s.risk.score}/100 with an active pool is expected for a regulated bond.`
              : `At ${s.risk.score}/100 the pool goes on ice: no new borrowing.`
        }</p>
        <table>
          <thead><tr><th>Factor</th><th>Detail</th><th class="num">Points</th></tr></thead>
          <tbody>
          ${parts.map(([n, p, d]) => `<tr><td>${n}</td><td class="muted">${d}</td><td class="num">${p}</td></tr>`).join("")}
          ${
            s.risk.frozen || Number(s.risk.shortfall) > 0
              ? `<tr><td><strong>Frozen or short</strong></td><td class="muted">overrides the sum</td><td class="num"><strong>100</strong></td></tr>`
              : `<tr><td><strong>Total</strong></td><td class="muted">computed by <code>guard.risk()</code></td><td class="num"><strong>${sum}</strong></td></tr>`
          }
          </tbody>
        </table>
        <p class="small muted">Issuer flags attested from Horizon ${ago(now - Number(s.risk.flags.attested_at))}.</p>
      </div>

      <div class="card">
        <h2>Borrower's loan</h2>
        <dl class="kv">
          <dt>Collateral</dt><dd>${num(s.borrower.collateralRwa, 2)} ${M.code} ($${usd(s.borrower.collateralValue)})</dd>
          <dt>Borrow limit</dt><dd>${s.borrower.priced ? `${usd(s.borrower.borrowLimit)} USDC` : "no price"} <span class="muted small">value × ${num(s.rwa.cFactor * 100)}% × USDC factor ${num(s.usdc.lFactor * 100)}%</span></dd>
          <dt>Debt</dt><dd>${usd(s.borrower.debtUsdc)} USDC</dd>
          <dt>Health factor</dt><dd>${!s.borrower.priced ? `<span class="pill warn">no price</span>` : `<span class="pill ${healthCls}">${h === null ? "no debt" : h.toFixed(3)}</span>`}
            <div class="muted small" style="margin-top:6px">Below 1.000 the loan can be liquidated.</div></dd>
          <dt>Borrower</dt><dd>${link("account", M.borrower)}</dd>
          ${s.backstopDebt > 0 ? `<dt>Bad debt</dt><dd>${usd(s.backstopDebt)} USDC, now owed by the Blend backstop
            <div class="muted small" style="margin-top:6px">A liquidation left this debt uncovered by collateral, so Blend moved it to the
            backstop, whose deposit absorbs the loss instead of lenders.</div></dd>` : ""}
        </dl>
        ${s.borrower.debtUsdc === 0 && s.borrower.collateralRwa === 0 ? `<p class="small muted" style="margin-top:16px">No open loan.
          ${s.backstopDebt > 0 ? `This borrower's loan was liquidated: see the <a href="./activity.html">activity feed</a>.` : `The borrower hasn't borrowed yet.`}</p>` : ""}
        <div style="margin-top:16px;${s.borrower.priced ? "" : "display:none"}">
          <div class="small muted" style="margin-bottom:6px">Limit used: ${num(
            (s.borrower.debtUsdc / Math.max(s.borrower.borrowLimit, 1e-9)) * 100,
            1,
          )}%</div>
          <div class="bar"><span style="width:${Math.min(100, (s.borrower.debtUsdc / Math.max(s.borrower.borrowLimit, 1e-9)) * 100)}%"></span></div>
        </div>
      </div>
    </div>

    <div class="grid g2" style="margin-top:16px">
      <div class="card">
        <h2>Prices</h2>
        <table class="stack">
          <thead><tr><th>Asset</th><th>Source</th><th class="num">Price</th><th class="num">Updated</th></tr></thead>
          <tbody>
            <tr><td data-l="Asset">${M.code}</td><td data-l="Source">Issuer NAV</td><td class="num" data-l="Price">$${usd(nav, 4)}</td>
              <td class="num" data-l="Updated">${ago(Number(s.risk.nav_age))}</td></tr>
            <tr><td data-l="Asset">USDC</td><td data-l="Source"><b>Median used by the pool</b></td><td class="num" data-l="Price">${s.usdcPrice ? `$${usd(usdcPx, 4)}` : "no price"}</td>
              <td class="num" data-l="Updated">${s.usdcPrice ? ago(now - Number(s.usdcPrice.timestamp)) : "-"}</td></tr>
            ${s.usdcFeeds
              .map(
                (f) => `<tr><td data-l="Asset">USDC feed</td><td data-l="Source">${link("contract", f.contract, f.name)} ${
                  !f.ok ? `<span class="pill bad">unreadable</span>` : f.fresh ? "" : `<span class="pill bad">stale</span>`
                }</td><td class="num" data-l="Price">${f.ok ? `$${usd(f.price, 4)}` : "-"}</td><td class="num" data-l="Updated">${f.ok ? ago(now - f.timestamp) : "-"}</td></tr>`
              )
              .join("")}
          </tbody>
        </table>
        <p class="small muted">USDC comes from three independent oracles. If fewer than two are readable and under 24 hours old, or any fresh one is more than 2% from their median, there's no USDC price, so the pool can't lend or liquidate on a single feed. Blend rejects any price older than 24 hours. A keeper republishes the NAV every 12 hours.</p>
      </div>
      <div class="card">
        <h2>Pool reserves</h2>
        <table class="stack">
          <thead><tr><th>Reserve</th><th class="num">Supplied</th><th class="num">Borrowed</th><th class="num">Supply rate</th><th class="num">Borrow rate</th><th class="num">Collateral factor</th></tr></thead>
          <tbody>
            <tr><td data-l="Reserve">USDC</td><td class="num" data-l="Supplied">${usd(s.usdc.supplied)}</td><td class="num" data-l="Borrowed">${usd(s.usdc.borrowed)}</td><td class="num" data-l="Supply rate">${pct(s.usdc.supplyApr)}</td><td class="num" data-l="Borrow rate">${pct(s.usdc.borrowApr)}</td><td class="num" data-l="Collateral factor">${num(s.usdc.cFactor * 100)}%</td></tr>
            <tr><td data-l="Reserve">${M.code}</td><td class="num" data-l="Supplied">${usd(s.rwa.supplied)}</td><td class="num" data-l="Borrowed">${usd(s.rwa.borrowed)}</td><td class="num" data-l="Supply rate">${s.rwa.borrowed > 0 ? pct(s.rwa.supplyApr) : "–"}</td><td class="num" data-l="Borrow rate">${s.rwa.borrowed > 0 ? pct(s.rwa.borrowApr) : "–"}</td><td class="num" data-l="Collateral factor">${num(s.rwa.cFactor * 100)}%</td></tr>
          </tbody>
        </table>
        <p class="small muted">USDC utilization ${num(s.usdc.util * 100, 1)}%. Lenders can withdraw up to ${usd(Math.max(0, s.usdc.supplied - s.usdc.borrowed))} USDC now;
        new loans can take ${usd(s.usdc.borrowable)} USDC more, because Blend stops lending at ${num(s.usdc.maxUtil * 100)}% utilization.
        Yearly rates as of now, from Blend's rate curve with this reserve's on-chain settings. Lenders get the borrowers' interest less the backstop's ${num(s.backstopRate * 100)}%.${
          s.backstopDebt > 0.005 ? ` Borrowed includes ${usd(s.backstopDebt)} USDC of bad debt that Blend moved to the backstop after a liquidation; no borrower owes it.` : ""
        } No one borrows ${M.code}; it is collateral only.</p>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <h2>Contracts</h2>
      <dl class="kv">
        <dt>Guard</dt><dd>${link("contract", M.guard, M.guard)} ${
          guardIsAdmin ? `<span class="pill ok">pool admin</span>` : `<span class="pill bad">not pool admin</span>`
        }</dd>
        <dt>Blend pool</dt><dd>${link("contract", M.pool, M.pool)} <span class="muted small">status ${s.status} (${statusName(s.status)})</span></dd>
        <dt>NAV oracle</dt><dd>${link("contract", M.nav_oracle, M.nav_oracle)}</dd>
        <dt>${M.code}</dt><dd>${link("contract", M.rwa, M.rwa)} <span class="muted small">${M.rwa_asset.split(":")[0]} issued by ${link("account", M.issuer)}</span></dd>
        <dt>USDC price_guard</dt><dd>${link("contract", D.price_guard, D.price_guard)} <span class="muted small">median of Reflector, RedStone and Chainlink</span></dd>
      </dl>
    </div>`;
}

const updated = document.getElementById("updated")!;
let reading = false; // a slow read is never overlapped by the next one, so an older result can't draw over a newer one
async function refresh() {
  if (reading) return;
  reading = true;
  // Keep the last time on screen while refreshing, so nothing below it moves.
  updated.classList.add("busy");
  if (!updated.textContent) updated.textContent = "Reading testnet…";
  try {
    const s = await snapshot();
    lastSnap = s;
    render(s);
    calc();
    updated.textContent = `Read from testnet at ${s.at.toLocaleTimeString()} · refreshes every 20 s`;
    updated.classList.remove("busy");
  } catch (e) {
    // After one good read, keep it on screen and say it is not current; the next refresh tries again.
    if (lastSnap) updated.textContent = `Last read at ${lastSnap.at.toLocaleTimeString()} · testnet did not answer just now, retrying in 20 s`;
    else {
      showError(document.getElementById("body")!, e);
      updated.textContent = "";
    }
    updated.classList.remove("busy");
  } finally {
    reading = false;
  }
}
refresh();
setInterval(refresh, 20_000);

// "Try a loan": the borrower's request, simulated by Blend. Simulation needs no signature.
let lastSnap: Snapshot | null = null;
const ref = { code: M.code, pool: M.pool, rwa: M.rwa, rwa_asset: M.rwa_asset, usdc: D.usdc };
document.getElementById("tryBtn")!.onclick = async () => {
  const out = document.getElementById("tryOut")!;
  const n = Number((document.getElementById("tryAmt") as HTMLInputElement).value);
  if (!(n > 0)) return void (out.textContent = "Enter an amount.");
  out.className = "preview small";
  out.textContent = "Asking Blend…";
  const r = await U.preflight(M.borrower, ref, [{ type: "borrow", asset: D.usdc, amount: U.toUnits(n) }]).catch((e) => ({
    ok: false as const,
    reason: String(e?.message ?? e),
  }));
  if (r.ok) {
    const s = lastSnap;
    const debt = s ? (Number(r.after.liabilities[String(s.usdc.index)] ?? 0n) / 1e7) * s.usdc.dRate : null;
    out.className = "preview small ok";
    out.textContent = `✓ Blend would accept.${debt !== null && s ? ` Debt would be ${usd(debt)} USDC, health ${num(s.borrower.borrowLimit / debt, 3)}.` : ""}`;
  } else {
    out.className = "preview small bad";
    out.textContent = `✗ Blend would refuse: ${r.reason}`;
  }
};

// Loan calculator: Blend's own rules, applied to the live snapshot.
function pct(x: number) {
  return `${num(x * 100, 2)}%`;
}
let rawUsdc: any = null;
// The USDC reserve's rate settings, for the rate after the new loan.
read(M.pool, "get_reserve", new Address(D.usdc).toScVal())
  .then((r) => {
    rawUsdc = r;
    calc();
  })
  .catch(() => {});
function calc() {
  const s = lastSnap;
  const out = document.getElementById("calcOut");
  if (!s || !out) return;
  const col = Number((document.getElementById("calcCol") as HTMLInputElement).value) || 0;
  const bor = Number((document.getElementById("calcBor") as HTMLInputElement).value) || 0;
  const nav = s.rwaPrice ? Number(s.rwaPrice.price) / 1e7 : 0;
  const pu = s.usdcPrice ? Number(s.usdcPrice.price) / 1e7 : 0;
  if (!(nav > 0 && pu > 0)) return void (out.innerHTML = `<dt>Status</dt><dd>No price right now, so Blend can't value a loan.</dd>`);
  const value = col * nav;
  const limit = (value * s.rwa.cFactor * s.usdc.lFactor) / pu;
  const free = s.usdc.borrowable;
  const util = (s.usdc.borrowed + bor) / Math.max(s.usdc.supplied, 1e-9);
  const rate = rawUsdc ? borrowRate(rawUsdc.config, Number(rawUsdc.data.ir_mod) / 1e7, util) : s.usdc.borrowApr;
  const health = bor > 0 ? limit / bor : null;
  const liqNav = bor > 0 && limit > 0 ? (nav * bor) / limit : null;
  const rows: string[] = [
    `<dt>Collateral value</dt><dd>$${usd(value)} <span class="muted small">${num(col, 0)} × NAV $${usd(nav, 4)}</span></dd>`,
    `<dt>Borrow limit</dt><dd>${usd(limit)} USDC <span class="muted small">× ${num(s.rwa.cFactor * 100)}% × ${num(s.usdc.lFactor * 100)}%</span></dd>`,
    `<dt>Health</dt><dd>${health === null ? "no loan" : bor > free ? `<span class="pill">${num(health, 3)}</span> <span class="muted small">not reachable: see Pool cash</span>` : health >= 1 ? `<span class="pill ${health < 1.1 ? "warn" : "ok"}">${num(health, 3)}</span>` : `<span class="pill bad">${num(health, 3)}: over the limit, Blend refuses</span>`}</dd>`,
  ];
  if (liqNav !== null && health !== null && health >= 1)
    rows.push(`<dt>Liquidation at</dt><dd>NAV below $${usd(liqNav, 4)} <span class="muted small">a ${num((1 - liqNav / nav) * 100, 1)}% fall</span></dd>`);
  if (bor > 0)
    rows.push(
      bor > free
        ? `<dt>Pool cash</dt><dd><span class="pill bad">Blend would refuse: only ${usd(free)} USDC can be borrowed now</span> <span class="muted small">Blend caps the pool at ${num(s.usdc.maxUtil * 100)}% lent out</span></dd>`
        : `<dt>Interest</dt><dd>${pct(rate)} a year now, about ${usd(bor * rate)} USDC a year <span class="muted small">rate after this loan, at ${num(util * 100, 1)}% utilization; it moves with the pool</span></dd>`,
    );
  if (s.status > 1) rows.push(`<dt>Pool</dt><dd><span class="pill bad">${statusName(s.status)}: no new loans right now</span></dd>`);
  out.innerHTML = rows.join("");
}
for (const id of ["calcCol", "calcBor"]) document.getElementById(id)!.addEventListener("input", calc);
