import { events } from "./chain";
import { layout, link, showError } from "./layout";

const page = layout("activity.html");
page.innerHTML = `
  <div class="page-head"><div><div class="eyebrow">On-chain events</div><h1>Activity</h1>
  <p class="lede" style="margin:0">Every action by the issuers, the keeper, the watcher and the guards, read from contract events on testnet.
  Click a transaction to verify it on the explorer.</p></div></div>
  <div class="card"><div id="feed"><div class="loading">Reading events from the RPC…</div></div></div>`;

const TONE: Record<string, string> = {
  "Issuer froze": "bad",
  "Issuer clawback": "bad",
  "Issuer unfroze": "ok",
  "Issuer mint": "ok",
  "Pool status changed": "warn",
  "Issuer flags attested": "",
  "NAV published": "",
  "Liquidation started": "warn",
  "Liquidation filled": "warn",
};

(async () => {
  const feed = document.getElementById("feed")!;
  try {
    const list = await events();
    if (!list.length) {
      feed.innerHTML = `<p class="muted">No events in the RPC's retention window yet.</p>`;
      return;
    }
    feed.innerHTML = `
      <table>
        <thead><tr><th>Time (UTC)</th><th>Market</th><th>Event</th><th>Detail</th><th class="num">Transaction</th></tr></thead>
        <tbody>${list
          .map((e) => {
            const tone = TONE[e.kind];
            const label = tone ? `<span class="pill ${tone}">${e.kind}</span>` : e.kind;
            return `<tr><td class="mono small">${e.at.replace("T", " ").replace("Z", "")}</td>
              <td><a href="./dashboard.html?m=${e.market}">${e.market}</a></td>
              <td>${label}</td><td>${e.detail}${
                e.reactedIn !== undefined ? ` <span class="pill ok">guard reacted in ${e.reactedIn}s</span>` : ""
              }</td><td class="num">${link("tx", e.tx)}</td></tr>`;
          })
          .join("")}</tbody>
      </table>
      <p class="small muted">${list.length} events · Stellar RPC keeps about 7 days of events.</p>`;
  } catch (e) {
    showError(feed, e);
  }
})();
