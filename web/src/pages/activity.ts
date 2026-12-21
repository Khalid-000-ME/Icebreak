import { events } from "../lib/chain";
import watcherLog from "../../../deployments/runs/watcher-log.jsonl?raw";

/** Sync transactions sent by the watcher, from its own log. */
const WATCHER_TX = new Set(watcherLog.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).sync_tx as string));
import { layout, link, showError } from "../lib/layout";

const page = layout("activity.html");
page.innerHTML = `
  <div class="page-head"><div><div class="eyebrow">On-chain events</div><h1>Activity</h1>
  <p class="lede" style="margin:0">Every action by the issuers, the keeper, the watcher and the guards, read from contract events on testnet.
  Click a transaction to verify it on the explorer.</p></div></div>
  <div id="reacts"></div>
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
      const rs = list.filter((e) => e.reactedIn !== undefined && WATCHER_TX.has(e.tx)).map((e) => e.reactedIn!);
    if (rs.length)
      document.getElementById("reacts")!.innerHTML = `<div class="reacts">
        <div><div class="v">${rs.length}</div><div class="l">watcher reactions (no manual sync)</div></div>
        <div><div class="v">${Math.min(...rs)} s</div><div class="l">fastest</div></div>
        <div><div class="v">${(rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(1)} s</div><div class="l">average</div></div>
        <div><div class="v">${list.length}</div><div class="l">events on-chain</div></div></div>`;
    feed.innerHTML = `<p class="muted">No events in the RPC's retention window yet.</p>`;
      return;
    }
    feed.innerHTML = `
      <table class="stack">
        <thead><tr><th>Time (UTC)</th><th>Market</th><th>Event</th><th>Detail</th><th class="num">Transaction</th></tr></thead>
        <tbody>${list
          .map((e) => {
            const tone = TONE[e.kind];
            const label = tone ? `<span class="pill ${tone}">${e.kind}</span>` : e.kind;
            return `<tr><td class="mono small" data-l="Time">${e.at.replace("T", " ").replace("Z", "")}</td>
              <td data-l="Market"><a href="./dashboard.html?m=${e.market}">${e.market}</a></td>
              <td data-l="Event">${label}</td><td data-l="Detail">${e.detail}${
                e.reactedIn !== undefined ? ` <span class="pill ${WATCHER_TX.has(e.tx) ? "ok" : ""}">${WATCHER_TX.has(e.tx) ? "watcher" : "script"} sync, ${e.reactedIn} s after the issuer</span>` : ""
              }</td><td class="num" data-l="Transaction">${link("tx", e.tx)}</td></tr>`;
          })
          .join("")}</tbody>
      </table>
      <p class="small muted">${list.length} events · Stellar RPC keeps about 7 days of events.</p>`;
  } catch (e) {
    showError(feed, e);
  }
})();
