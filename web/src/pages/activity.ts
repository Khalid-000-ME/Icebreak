import { events, statusName } from "../lib/chain";
import { ago, layout, link, showError } from "../lib/layout";
import { replaySteps, ReplayStep, watcherReactions, Reaction } from "../lib/watch";

const page = layout("activity.html");
page.innerHTML = `
  <div class="page-head"><div><div class="eyebrow">On-chain events</div><h1>Activity</h1>
  <p class="lede" style="margin:0">Every action by the issuers, the keeper, the watcher and the guards, read from testnet.
  Click a transaction to verify it on the explorer.</p></div></div>
  <div class="card section" id="replay"><h2>Replay: an issuer freezes the bond</h2><div class="loading">Loading the run's transactions from Horizon…</div></div>
  <div class="card section" id="watcher"><h2>The watcher</h2><div class="loading">Reading the watcher's transactions from Horizon…</div></div>
  <div class="card section"><h2>Events</h2><div id="feed"><div class="loading">Reading events from the RPC…</div></div></div>`;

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
const utc = (iso: string) => iso.replace("T", " ").replace("Z", " UTC");

// ---------- replay ----------

const MEANING: Record<string, string> = {
  active: "Lending and borrowing are open.",
  "on ice": "No new borrowing. Lending, repaying and withdrawing still work.",
  frozen:
    "No new lending or borrowing: Blend refuses a new loan with error #1206 (InvalidPoolStatus). Repaying and withdrawing still work, so no one is trapped.",
};

function drawReplay(el: HTMLElement, steps: ReplayStep[]) {
  let at = 0;
  let timer = 0;
  const fromEvents = steps.every((s) => s.statusFrom === "events");
  const paint = () => {
    const f = document.activeElement as HTMLElement | null;
    const keep = f && el.contains(f) ? (f.dataset.rp ? `[data-rp="${f.dataset.rp}"]` : f.dataset.go ? `[data-go="${at}"]` : null) : null;
    const s = steps[at];
    const name = statusName(s.status);
    el.innerHTML = `
      <div class="rp-head"><h2>Replay: an issuer freezes the bond</h2>
        <div class="rp-ctl"><button class="btn ghost sm" data-rp="prev" ${at === 0 ? "disabled" : ""} aria-label="Previous step">←</button>
        <button class="btn primary sm" data-rp="play">${timer ? "Pause" : at === steps.length - 1 ? "Replay" : "Play"}</button>
        <button class="btn ghost sm" data-rp="next" ${at === steps.length - 1 ? "disabled" : ""} aria-label="Next step">→</button></div></div>
      <p class="small muted">The run on the current DELI26 guard, 2026-12-21. Each step is a real testnet transaction, loaded from Horizon.
      ${fromEvents ? "The pool status comes from each sync transaction's own events." : "The pool status comes from the watcher's log; the RPC keeps transaction events for about 7 days."}</p>
      <div class="rp-grid">
        <ol class="rp-steps">${steps
          .map(
            (x, i) => `<li class="${i === at ? "on" : i < at ? "done" : ""}"><button data-go="${i}">
              <span class="rp-n">${i + 1}</span><span><b>${x.who === "issuer" ? "Issuer" : "Watcher"}</b> · ${
                x.who === "issuer" ? x.title.replace(/^The issuer /, "") : `pool ${statusName(x.status)}`
              }${x.latency !== undefined ? ` <span class="muted small">+${x.latency} s</span>` : ""}</span></button></li>`,
          )
          .join("")}</ol>
        <div class="rp-stage" aria-live="polite">
          <div class="rp-state ${s.status <= 1 ? "ok" : s.status <= 3 ? "warn" : "bad"}"><span class="l">Pool status</span><span class="v">${name}</span></div>
          <p><b>Step ${at + 1} of ${steps.length}.</b> ${s.title}.</p>
          <p class="small">${s.who === "issuer" ? `The guard hasn't seen this yet, so the pool is still ${name}. ` : ""}${MEANING[name] ?? ""}</p>
          <dl class="kv">
            <dt>Transaction</dt><dd>${link("tx", s.hash, `${s.hash.slice(0, 10)}…`)} ${s.ok ? `<span class="pill ok">successful</span>` : `<span class="pill bad">failed</span>`}</dd>
            <dt>Time</dt><dd>${s.at ? utc(s.at) : "-"} · ledger ${s.ledger ?? "-"}</dd>
            <dt>Reaction</dt><dd>${s.latency !== undefined ? `${s.latency} s after the issuer's transaction, with no one calling sync by hand` : "– (the issuer's own action)"}</dd>
            <dt>Risk score</dt><dd>${s.score !== undefined ? `${s.score}/100 at that moment` : "–"}</dd>
          </dl>
        </div>
      </div>`;
    if (keep) {
      const b = el.querySelector<HTMLButtonElement>(keep);
      (b && !b.disabled ? b : el.querySelector<HTMLButtonElement>('[data-rp="play"]'))?.focus();
    }
    const stage = el.querySelector<HTMLElement>(".rp-stage");
    if (stage && stageMin) stage.style.minHeight = `${stageMin}px`;
  };
  // Lock the stage to its tallest step, so the page below never jumps between steps.
  let stageMin = 0;
  const measure = () => {
    stageMin = 0;
    const was = at;
    for (at = 0; at < steps.length; at++) {
      paint();
      stageMin = Math.max(stageMin, el.querySelector<HTMLElement>(".rp-stage")?.offsetHeight ?? 0);
    }
    at = was;
  };
  const stop = () => {
    clearInterval(timer);
    timer = 0;
  };
  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    if (b.dataset.go) {
      stop();
      at = Number(b.dataset.go);
    } else if (b.dataset.rp === "prev") {
      stop();
      at = Math.max(0, at - 1);
    } else if (b.dataset.rp === "next") {
      stop();
      at = Math.min(steps.length - 1, at + 1);
    } else if (b.dataset.rp === "play") {
      if (timer) stop();
      else {
        if (at === steps.length - 1) at = 0;
        timer = window.setInterval(() => {
          at = Math.min(steps.length - 1, at + 1);
          if (at === steps.length - 1) stop();
          paint();
        }, 2600);
      }
    }
    paint();
  };
  measure();
  paint();
  document.fonts?.ready.then(() => (measure(), paint()));
  window.addEventListener("resize", () => {
    measure();
    paint();
  });
}

// ---------- watcher ----------

function drawWatcher(el: HTMLElement, rs: Reaction[]) {
  const timed = rs.filter((r) => r.latency !== undefined).map((r) => r.latency!);
  const last = rs[0];
  el.innerHTML = `<h2>The watcher</h2>
    <p class="small">A small service that follows each bond's asset contract and NAV oracle, and calls <code>guard.sync()</code> seconds after an issuer acts.
    It runs on the operator's machine with a key that has no special powers, so this page can only see what it did on-chain: its transactions, read from Horizon.</p>
    ${
      rs.length
        ? `<div class="reacts">
        <div><div class="v">${ago(Math.round((Date.now() - Date.parse(last.syncAt)) / 1000))}</div><div class="l">last sync on-chain</div></div>
        <div><div class="v">${rs.length}</div><div class="l">recent syncs</div></div>
        <div><div class="v">${timed.length ? `${Math.min(...timed)} s` : "-"}</div><div class="l">fastest reaction</div></div>
        <div><div class="v">${timed.length ? `${(timed.reduce((a, b) => a + b, 0) / timed.length).toFixed(1)} s` : "-"}</div><div class="l">average reaction</div></div></div>
      <table class="stack"><thead><tr><th>Time (UTC)</th><th>Market</th><th>Issuer action</th><th>Watcher sync</th><th class="num">Reaction</th></tr></thead><tbody>${rs
        .slice(0, 10)
        .map(
          (r) => `<tr><td class="mono small" data-l="Time">${utc(r.syncAt)}</td><td data-l="Market"><a href="./dashboard.html?m=${r.market}">${r.market}</a></td>
          <td data-l="Issuer action">${r.trigger ? `${r.trigger.action} ${link("tx", r.trigger.hash, `${r.trigger.hash.slice(0, 8)}…`)}` : `<span class="muted">none in the 2 minutes before</span>`}</td>
          <td data-l="Watcher sync">${link("tx", r.sync, `${r.sync.slice(0, 8)}…`)}</td><td class="num" data-l="Reaction">${r.latency !== undefined ? `${r.latency} s` : "-"}</td></tr>`,
        )
        .join("")}</tbody></table>
      <p class="small muted">Reaction = time between the issuer's transaction and the watcher's sync, from ledger close times (one ledger is about 5 s).
      The keeper republishes each NAV every 12 hours and the watcher syncs after those too, with no change in pool status. A quiet gap means no issuer acted.</p>`
        : `<p class="muted">No watcher transactions found.</p>`
    }`;
  return new Set(rs.map((r) => r.sync));
}

// ---------- events ----------

async function drawFeed(watcherTxs: Promise<Set<string>>) {
  const feed = document.getElementById("feed")!;
  try {
    const [list, mine] = await Promise.all([events(), watcherTxs.catch(() => new Set<string>())]);
    if (!list.length) {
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
            const w = mine.has(e.tx);
            return `<tr><td class="mono small" data-l="Time">${e.at.replace("T", " ").replace("Z", "")}</td>
              <td data-l="Market"><a href="./dashboard.html?m=${e.market}">${e.market}</a></td>
              <td data-l="Event">${label}</td><td data-l="Detail">${e.detail}${
                e.reactedIn !== undefined ? ` <span class="pill ${w ? "ok" : ""}">${w ? "watcher" : "script"} sync, ${e.reactedIn} s after the issuer</span>` : ""
              }</td><td class="num" data-l="Transaction">${link("tx", e.tx)}</td></tr>`;
          })
          .join("")}</tbody>
      </table>
      <p class="small muted">${list.length} events · Stellar RPC keeps about 7 days of events.</p>`;
  } catch (e) {
    showError(feed, e);
  }
}

const replayEl = document.getElementById("replay")!;
replaySteps()
  .then((s) => drawReplay(replayEl, s))
  .catch((e) => showError(replayEl, e));
const watcherEl = document.getElementById("watcher")!;
const watcherTxs = watcherReactions().then((rs) => drawWatcher(watcherEl, rs));
watcherTxs.catch((e) => showError(watcherEl, e));
drawFeed(watcherTxs);
