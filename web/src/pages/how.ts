import { MARKETS, D as G } from "../lib/chain";

const D = MARKETS.find((m) => m.code === "DELI26") ?? MARKETS[0];
import { layout, link } from "../lib/layout";

const page = layout("how.html");
page.innerHTML = `
  <div class="page-head"><div><div class="eyebrow">Architecture</div><h1>How it works</h1>
  <p class="lede" style="margin:0">Five parts, all on Stellar testnet. Three contracts are ours: the guard, the NAV oracle and price_guard. Everything else is Stellar's own asset contract,
  Blend's own pool code, and the Reflector and RedStone price feeds.</p></div></div>

  <div class="flow">Issuer (DELI26) ──set_authorized / clawback──▶ Stellar Asset Contract
      │                                              │
      │ publish_nav                                  │ authorized(pool), balance(pool)
      ▼                                              ▼
 NAV oracle (SEP-40) ◀──lastprice── Blend v2 pool ◀──set_status── Guard (pool admin)
      │                                   ▲                        ▲
      └──USDC──▶ price_guard              │ submit                 │ sync (keeper, anyone)
             median of Reflector         lender · borrower · liquidator
             and RedStone</div>

  <div class="grid g2 section">
    <div class="card"><h3>1 · The asset</h3><p><strong>DELI26</strong> is a classic Stellar asset with
      <code>AUTH_REQUIRED</code>, <code>AUTH_REVOCABLE</code> and <code>CLAWBACK_ENABLED</code>, used through its
      Stellar Asset Contract ${link("contract", D.rwa)}. Freeze and clawback are the network's own issuer powers.</p></div>
    <div class="card"><h3>2 · The price feed</h3><p>A Blend pool reads every price from one SEP-40 oracle
      ${link("contract", D.nav_oracle)}. For DELI26 it returns the issuer's published NAV with its timestamp.
      For USDC it asks ${link("contract", G.price_guard)}, which reads Reflector and RedStone live and returns their
      median. If either is unreadable or older than 24 hours, or either is more than 2% from their median, it returns no price, so the pool
      can't lend or liquidate on one unconfirmed feed.</p></div>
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
  </div>`;
