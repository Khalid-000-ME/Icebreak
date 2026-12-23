import { MARKETS, D as G } from "../lib/chain";

const D = MARKETS.find((m) => m.code === "DELI26") ?? MARKETS[0];
import { layout, link } from "../lib/layout";

const page = layout("how.html");
page.innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Architecture</div><h1>How it works</h1>
  <p class="lede" style="margin:0">Five parts, all on Stellar testnet. Three contracts are ours: the guard, the NAV oracle and price_guard. Everything else is Stellar's own asset contract,
  Blend's own pool code, and the Reflector, RedStone and Chainlink price feeds.</p></div></div>

  <ol class="flow-m">
    <li><b>1.</b> The issuer freezes, claws back, or publishes a NAV for ${D.code}.</li>
    <li><b>2.</b> The watcher sees the event within seconds; the keeper also checks every 12 hours.</li>
    <li><b>3.</b> Anyone may call <code>guard.sync()</code>: the guard reads the asset contract and the NAV oracle.</li>
    <li><b>4.</b> The guard, as the Blend pool's admin, sets the pool to active, on ice or frozen.</li>
    <li><b>5.</b> Blend prices loans from the NAV oracle; USDC comes from price_guard, the median of Reflector, RedStone and Chainlink.</li>
  </ol>
  <div class="flow">Issuer (DELI26) ──set_authorized / clawback──▶ Stellar Asset Contract
      │                                              │
      │ publish_nav                                  │ authorized(pool), balance(pool)
      ▼                                              ▼
 NAV oracle (SEP-40) ◀──lastprice── Blend v2 pool ◀──set_status── Guard (pool admin)
      │                                   ▲                        ▲
      └──USDC──▶ price_guard              │ submit                 │ sync (keeper, anyone)
             median of Reflector,        lender · borrower · liquidator
             RedStone, Chainlink</div>

  <div class="grid g2 section">
    <div class="card"><h3>1 · The asset</h3><p><strong>DELI26</strong> is a classic Stellar asset with
      <code>AUTH_REQUIRED</code>, <code>AUTH_REVOCABLE</code> and <code>CLAWBACK_ENABLED</code>, used through its
      Stellar Asset Contract ${link("contract", D.rwa)}. Freeze and clawback are the network's own issuer powers.</p></div>
    <div class="card"><h3>2 · The price feed</h3><p>A Blend pool reads every price from one SEP-40 oracle
      ${link("contract", D.nav_oracle)}. For DELI26 it returns the issuer's published NAV with its timestamp.
      For USDC it asks ${link("contract", G.price_guard)}, which reads Reflector, RedStone and Chainlink live and returns
      their median. It needs at least two of them readable and under 24 hours old, and every one it uses within 2% of
      the median; otherwise it returns no price, so the pool can't lend or liquidate on one unconfirmed feed.</p></div>
    <div class="card"><h3>3 · The lending market</h3><p>A Blend v2 pool ${link("contract", D.pool)} running
      Blend's unchanged contract code, deployed from the wasm Blend installed on testnet. DELI26 is collateral
      at a 50% factor; USDC is lent and borrowed.</p></div>
    <div class="card"><h3>4 · The guard</h3><p>${link("contract", D.guard)} is the pool's admin. Its
      <code>sync()</code> reads the asset's real state and sets Blend's pool status. Anyone can call it.</p></div>
    <div class="card"><h3>5 · Keeper and watcher</h3><p><code>guard.sync</code> can be called by anyone. A keeper
      republishes the NAV and attests the issuer's flags every 12 hours. A watcher reads each market's asset and
      oracle events every 5 seconds and calls <code>sync</code> as soon as an issuer freezes, claws back, mints or
      moves the NAV, so the pool reacts within seconds. The Activity page shows each reaction time.</p></div>
  </div>

  <div class="card section">
    <h2>What sync() does</h2>
    <table>
      <thead><tr><th>On-chain state the guard reads</th><th>Pool status it sets</th></tr></thead>
      <tbody>
        <tr><td>Issuer de-authorized the pool (<code>authorized(pool) == false</code>)</td><td><span class="pill bad">4 · frozen</span> no borrowing, no new deposits</td></tr>
        <tr><td>Pool's real DELI26 balance is below Blend's books (a clawback)</td><td><span class="pill bad">4 · frozen</span></td></tr>
        <tr><td>NAV older than 24 hours, or risk score ≥ 90</td><td><span class="pill warn">2 · on ice</span> no borrowing</td></tr>
        <tr><td>All clear again, after the guard set the status</td><td><span class="pill ok">0 · active</span></td></tr>
      </tbody>
    </table>
    <p class="small muted">The guard only lifts restrictions it set itself. A fresh NAV can score at most 80,
    so with an authorized, fully backed asset only a stale NAV puts the pool on ice.</p>
  </div>

  <div class="grid g2 section">
    <div class="card"><h2>Liquidation route</h2>
      <p><code>start_liquidation</code> opens Blend's Dutch auction. <code>fill_liquidation</code> fills it,
      repays the debt and withdraws the seized DELI26 to the liquidator in one Blend <code>submit</code>.</p>
      <p>Both refuse while the asset is frozen, short or priced from a stale NAV, and the fill only runs
      for liquidators the issuer has authorized. Blend's own fill stays permissionless, but collateral can
      only ever leave the pool for accounts the issuer authorized, because the asset contract enforces it.</p></div>
    <div class="card"><h2>Risk score</h2>
      <p>Clawback +25, can freeze +15, authorization required +5, NAV age up to +15 (stale +40), exit
      liquidity up to +20. A frozen asset or any shortfall scores 100.</p>
      <p>DELI26 scores <strong>65</strong> right after a NAV update, rising to about 72 before the 12-hour keeper republishes it: it has every issuer power and no secondary market. The
      score drives the pool status; it does not change Blend's collateral factor, which Blend time-locks
      for a week.</p></div>
  </div>

  <div class="grid g2 section">
    <div class="card"><h2>The keeper</h2>
      <p>Runs every 12 hours. It reads the issuer account's flags from Horizon and attests them on-chain
      (contracts can't read classic account flags), republishes the issuer's NAV, then calls
      <code>sync()</code>. Freeze and clawback detection don't depend on it: both are read on-chain.</p></div>
    <div class="card"><h2>Limits</h2>
      <ul class="muted" style="margin:0;padding-left:18px">
        <li>Unaudited; testnet only.</li>
        <li>The Blend code is unchanged, but this Blend deployment is ours, with our own testnet BLND in the backstop.</li>
        <li>DELI26 has no secondary market, so there's no exit route through a DEX.</li>
        <li>After a clawback the guard freezes the pool. Recovering the gap is up to the issuer and pool operator.</li>
      </ul></div>
  </div>
  <div class="card section"><h2>With and without RWA Guard</h2>
    <table><thead><tr><th>What happens</th><th>Plain Blend pool</th><th>Pool with RWA Guard</th></tr></thead><tbody>
      <tr><td>Issuer freezes the collateral in the pool</td><td>Keeps lending against tokens that can't move</td><td>Pool frozen within 5–10 s</td></tr>
      <tr><td>Issuer claws tokens back out of the pool</td><td>Its books still count the missing tokens</td><td>Shortfall detected, pool frozen</td></tr>
      <tr><td>Issuer stops publishing the NAV</td><td>Blend keeps using the last NAV for up to 24 h, then rejects the price</td><td>The risk score shows the NAV's age as it grows; at 24 h the pool goes on ice, a visible status</td></tr>
      <tr><td>A loan is liquidated</td><td>Anyone can fill Blend's auction and take the collateral position, but only accounts the issuer approved can ever withdraw it</td><td>The guard's fill runs only for issuer-approved liquidators and withdraws the collateral in the same step; it refuses while the asset is frozen, short or priced from a stale NAV</td></tr>
      <tr><td>One USDC oracle goes wrong</td><td>The pool trusts that single feed</td><td>No price unless at least two of three oracles are fresh and all fresh ones agree within 2%</td></tr>
    </tbody></table></div>

  <div class="card section" id="add"><h2>Add your own asset</h2>
    <p>Any Stellar asset whose issuer has <code>AUTH_REQUIRED</code>, <code>AUTH_REVOCABLE</code> and <code>CLAWBACK_ENABLED</code> can be guarded.
    Describe it in <code>scripts/markets/&lt;CODE&gt;.sh</code> (name, NAV, coupon, maturity, supply, collateral factor), then run
    <code>bash scripts/add_market.sh &lt;CODE&gt;</code>. It creates the asset contract, a NAV oracle with the issuer as publisher,
    a Blend pool with its own backstop, and the guard as the pool's admin. The keeper, the watcher and this site pick it up from
    <code>deployments/markets/</code>.</p></div>
`;
