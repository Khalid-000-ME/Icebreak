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

export const LOGO = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <path d="M12 2.5 20 5.5v6.2c0 4.7-3.3 8.5-8 9.8-4.7-1.3-8-5.1-8-9.8V5.5l8-3Z" stroke="currentColor" stroke-width="1.5"/>
  <path d="M8.5 12.2 11 14.6l4.6-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function layout(current: string, landing = false): HTMLElement {
  fonts();
  const nav = PAGES.map(
    ([href, label]) => `<a href="./${href}" class="${href === current ? "on" : ""}">${label}</a>`,
  ).join("");
  document.body.innerHTML = `
    <header class="site"><div class="bar">
      <a class="brand" href="./index.html">${LOGO}RWA Guard<sup>TM</sup></a>
      <nav class="main">${nav}</nav>
      <button class="menubtn" aria-expanded="false" aria-controls="mnav">Menu</button>
      <nav class="mnav" id="mnav">${nav}</nav>
      <span class="net"><span class="dot"></span>testnet · live</span>
      <a class="btn primary sm" href="./account.html">Lend &amp; borrow <span class="arr">→</span></a>
    </div></header>
    <main class="${landing ? "landing" : ""}"><div id="page" class="${landing ? "" : "wrap"}"></div></main>
    <footer class="site"><div class="wrap">
      <div class="cols">
        <div><a class="brand" href="./index.html" style="color:#fff">${LOGO}RWA Guard</a>
          <p class="big">Risk controls for Blend lending pools whose collateral is a regulated real-world asset.
          Every figure on this site is read live from Stellar testnet.</p></div>
        <div><h4>Product</h4>${PAGES.map(([h, l]) => `<a href="./${h}">${l}</a>`).join("")}</div>
        <div><h4>Markets</h4>${MARKETS.map((m) => `<a href="./dashboard.html?m=${m.code}">${m.code}</a>`).join("")}</div>
        <div><h4>On-chain</h4>${MARKETS.map((m) => `<a href="${EXPLORER}/contract/${m.guard}" target="_blank" rel="noopener">${m.code} guard ↗</a>`).join("")}
          <a href="${EXPLORER}/contract/${D.blend_backstop}" target="_blank" rel="noopener">Blend backstop ↗</a></div>
      </div>
      <div class="legal"><span>Unaudited · testnet only · nothing here is simulated</span><span>Built on Stellar, Soroban, Blend v2, Reflector and RedStone</span></div>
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
export const link = (kind: "contract" | "tx" | "account", id: string, text?: string) =>
  `<a class="mono" href="${EXPLORER}/${kind}/${id}" target="_blank" rel="noopener">${text ?? short(id)}</a>`;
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
