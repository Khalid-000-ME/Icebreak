import { snapshot, statusName } from "./chain";
import { layout, riskPill, statusPill, usd, ago, showError } from "./layout";

const page = layout("index.html");
page.innerHTML = `
  <section class="hero">
    <h1>Lend against real-world assets without trusting that the issuer won't freeze them.</h1>
    <p class="lede">Tokenized bonds and funds on Stellar are issued with real powers: the issuer can
    freeze holders and claw tokens back. Blend, Stellar's lending protocol, assumes collateral always moves
    and is always where its books say. RWA Guard is the Blend pool's admin. It watches the asset's real
    on-chain state and protects lenders the moment the issuer acts.</p>
    <div class="cta">
      <a class="btn primary" href="./dashboard.html">Open the live dashboard</a>
      <a class="btn ghost" href="./how.html">How it works</a>
    </div>
  </section>

  <section class="live-strip">
    <h3>Live now on Stellar testnet</h3>
    <div class="grid g4" id="live"><div class="loading">Reading the contracts…</div></div>
  </section>

  <section class="section">
    <h2>The problem</h2>
    <div class="grid g3">
      <div class="card"><h3>Freeze</h3><p>The issuer de-authorizes the pool's tokens. Blend keeps lending
      against collateral that can't move, and liquidations can't deliver it.</p></div>
      <div class="card"><h3>Clawback</h3><p>The issuer takes tokens back out of the pool. Blend's books
      still count collateral the pool no longer holds.</p></div>
      <div class="card"><h3>Stale NAV</h3><p>If the issuer stops publishing its NAV, loans keep being
      valued at an old price for up to a day.</p></div>
    </div>
  </section>

  <section class="section">
    <h2>What the guard does</h2>
    <div class="grid g2">
      <div class="card step"><span class="n">1</span><div><strong>Detects a freeze on-chain.</strong>
        <div class="muted">Reads <code>authorized(pool)</code> on the asset contract and sets the pool to
        frozen: no new loans, no new deposits.</div></div></div>
      <div class="card step"><span class="n">2</span><div><strong>Detects a clawback.</strong>
        <div class="muted">Compares the pool's real token balance with Blend's reserve books. Any gap
        freezes the pool.</div></div></div>
      <div class="card step"><span class="n">3</span><div><strong>Stops lending on stale prices.</strong>
        <div class="muted">If the issuer's NAV is older than 24 hours, borrowing stops until a fresh NAV is
        published.</div></div></div>
      <div class="card step"><span class="n">4</span><div><strong>Liquidates only to approved buyers.</strong>
        <div class="muted">Its liquidation route refuses frozen collateral and only pays out to liquidators
        the issuer has authorized.</div></div></div>
    </div>
    <p class="muted small">When the problem clears, the guard reopens the pool. It only ever lifts a
    restriction it set itself.</p>
  </section>

  <section class="section">
    <h2>Example asset: DELI26</h2>
    <div class="card" id="asset"><div class="loading">Reading the bond terms…</div></div>
  </section>

  <section class="section">
    <h2>Built on</h2>
    <div class="logos">
      <span>Stellar Asset Contract: auth required, revocable, clawback</span>
      <span>Blend v2: pool, backstop, auctions</span>
      <span>Reflector: live USDC price</span>
      <span>Soroban smart contracts (Rust)</span>
    </div>
  </section>`;

(async () => {
  const live = document.getElementById("live")!;
  const asset = document.getElementById("asset")!;
  try {
    const s = await snapshot();
    const age = Number(s.risk.nav_age);
    live.innerHTML = `
      <div class="card stat"><h3>Pool</h3><div>${statusPill(s.status)}</div>
        <div class="s">Blend status ${s.status} (${statusName(s.status)})</div></div>
      <div class="card stat"><h3>Risk score</h3><div>${riskPill(s.risk.score)}</div>
        <div class="s">${s.risk.frozen ? "Asset frozen" : "Asset moving normally"}</div></div>
      <div class="card stat"><h3>DELI26 NAV</h3><div class="v">$${usd(Number(s.risk.nav) / 1e7)}</div>
        <div class="s">published ${ago(age)}</div></div>
      <div class="card stat"><h3>Lent out</h3><div class="v">${usd(s.usdc.borrowed, 0)} USDC</div>
        <div class="s">of ${usd(s.usdc.supplied, 0)} USDC supplied</div></div>`;
    const t = s.terms!;
    asset.innerHTML = `
      <dl class="kv">
        <dt>Name</dt><dd>${t.name}</dd>
        <dt>NAV</dt><dd>$${usd(Number(s.risk.nav) / 1e7)} per token, published on-chain by the issuer</dd>
        <dt>Coupon</dt><dd>${(t.coupon_bps / 100).toFixed(1)}% a year</dd>
        <dt>Maturity</dt><dd>${new Date(Number(t.maturity) * 1000).toISOString().slice(0, 10)}</dd>
        <dt>Supply</dt><dd>${(Number(t.supply) / 1e7).toLocaleString()} tokens</dd>
        <dt>Borrow limit</dt><dd>${t.max_ltv_bps / 100}% of value</dd>
        <dt>Issuer powers</dt><dd>${[
          s.risk.flags.auth_required && "authorization required",
          s.risk.flags.auth_revocable && "can freeze",
          s.risk.flags.clawback_enabled && "can claw back",
        ].filter(Boolean).join(" · ")}</dd>
      </dl>`;
  } catch (e) {
    showError(live, e);
    asset.innerHTML = "";
  }
})();
