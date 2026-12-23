import "../styles/style.css";
import { D, EXPLORER, MARKETS, statusName } from "./chain";

const PAGES: [string, string][] = [
  ["index.html", "Overview"],
  ["dashboard.html", "Dashboard"],
  ["activity.html", "Activity"],
  ["how.html", "How it works"],
  ["verify.html", "Verify"],
  ["account.html", "Lend & borrow"],
];

// Geist from Google Fonts; the stack falls back to system fonts if it can't load.
function fonts() {
  if (document.getElementById("fonts")) return;
  const l = document.createElement("link");
  l.id = "fonts";
  l.rel = "stylesheet";
  l.href = "https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500&family=Geist+Mono:wght@400&display=swap";
  document.head.appendChild(l);
}

// Logo: a bond certificate on a shield (a tokenized bond, guarded). The certificate takes the
// background colour (--logo-bg) so the mark works on light and dark surfaces.
export const LOGO = `<svg width="22" height="22" viewBox="0 0 48 48" aria-hidden="true">
  <path d="M24 4 40 10v13c0 10-7 17.5-16 21C15 40.5 8 33 8 23V10z" fill="currentColor"/>
  <path d="M16 14h11l5 5v13H16z" fill="var(--logo-bg, #fff)"/>
  <path d="M27 14v5h5" fill="none" stroke="currentColor" stroke-width="1.8"/>
  <path d="M19 23h10M19 27h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;

export function layout(current: string, landing = false): HTMLElement {
  fonts();
  const nav = PAGES.map(
    ([href, label]) => `<a href="./${href}" class="${href === current ? "on" : ""}">${label}</a>`,
  ).join("");
  document.body.innerHTML = `
    <a class="skip" href="#page">Skip to content</a>
    <header class="site"><div class="bar">
      <a class="brand" href="./index.html">${LOGO}RWA Guard<sup>TM</sup></a>
      <nav class="main">${nav}</nav>
      <button class="menubtn" aria-expanded="false" aria-controls="mnav">Menu</button>
      <nav class="mnav" id="mnav">${nav}</nav>
      <span class="net"><span class="dot"></span>testnet · live</span>
      <a class="btn primary sm" href="./account.html">Lend &amp; borrow <span class="arr">→</span></a>
    </div></header>
    <main class="${landing ? "landing" : ""}"><div id="page" tabindex="-1" class="${landing ? "" : "wrap"}"></div></main>
    <footer class="site"><div class="wrap">
      <div class="cols">
        <div><a class="brand" href="./index.html" style="color:#fff;--logo-bg:#0d0c0b">${LOGO}RWA Guard</a>
          <p class="big">Risk controls for Blend lending pools whose collateral is a regulated real-world asset.
          Pool status, prices, NAVs and positions are read from Stellar testnet when a page loads; past runs link to their transactions.</p></div>
        <div><h4>Product</h4>${PAGES.map(([h, l]) => `<a href="./${h}">${l}</a>`).join("")}</div>
        <div><h4>Markets</h4>${MARKETS.map((m) => `<a href="./dashboard.html?m=${m.code}">${m.code}</a>`).join("")}</div>
        <div><h4>On-chain</h4>${MARKETS.map((m) => `<a href="${EXPLORER}/contract/${m.guard}" target="_blank" rel="noopener">${m.code} guard ↗</a>`).join("")}
          <a href="${EXPLORER}/contract/${D.blend_backstop}" target="_blank" rel="noopener">Blend backstop ↗</a></div>
      </div>
      <div class="legal"><span>Unaudited · testnet only</span><span>Built on Stellar, Soroban, Blend v2, Reflector, RedStone and Chainlink</span></div>
    </div></footer>`;
  const mb = document.querySelector<HTMLButtonElement>(".menubtn")!;
  mb.onclick = () => {
    const open = document.querySelector("header.site")!.classList.toggle("open");
    mb.setAttribute("aria-expanded", String(open));
    mb.textContent = open ? "Close" : "Menu";
  };
  requestAnimationFrame(reveal);
  return document.getElementById("page")!;
}

/** Fade elements marked .reveal in as they scroll into view. Call again after rendering new ones. */
export function reveal() {
  const io = new IntersectionObserver(
    (es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))),
    { threshold: 0.12 },
  );
  document.querySelectorAll(".reveal:not(.in)").forEach((el) => io.observe(el));
}

// ---------- formatting ----------

export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
/** Explorer link. Shortened labels stay on one line; only full-length IDs may wrap. */
export const link = (kind: "contract" | "tx" | "account", id: string, text?: string) => {
  const label = text ?? short(id);
  return `<a class="mono${label.length <= 24 ? " nowrap" : ""}" href="${EXPLORER}/${kind}/${id}" target="_blank" rel="noopener">${label}</a>`;
};
export const usd = (n: number, d = 2) =>
  n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const num = (n: number, d = 0) =>
  n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

export function ago(seconds: number): string {
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)} h ago`;
  return `${(seconds / 86400).toFixed(1)} days ago`;
}

export function statusPill(status: number): string {
  const name = statusName(status);
  const cls = status <= 1 ? "ok" : status <= 3 ? "warn" : "bad";
  return `<span class="pill ${cls}">Pool ${name}</span>`;
}

export function riskPill(score: number): string {
  const cls = score >= 90 ? "bad" : score >= 60 ? "warn" : "ok";
  return `<span class="pill ${cls}">Risk ${score}/100</span>`;
}

export function showError(el: HTMLElement, e: unknown) {
  el.innerHTML = `<div class="error">Could not read the testnet contracts: ${String(
    (e as any)?.message ?? e,
  )}. The RPC may be busy, so try reloading.</div>`;
}

/** Re-run `fn` every `ms`, showing when the data was last read. */
export function poll(fn: () => Promise<void>, ms = 20_000) {
  const run = () => fn().catch(() => {});
  run();
  setInterval(run, ms);
}
