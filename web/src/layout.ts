import "./style.css";
import { D, EXPLORER, MARKETS, statusName } from "./chain";

const PAGES: [string, string][] = [
  ["index.html", "Overview"],
  ["dashboard.html", "Dashboard"],
  ["activity.html", "Activity"],
  ["how.html", "How it works"],
];

export function layout(current: string): HTMLElement {
  const nav = PAGES.map(
    ([href, label]) => `<a href="./${href}" class="${href === current ? "on" : ""}">${label}</a>`,
  ).join("");
  document.body.innerHTML = `
    <header class="site"><div class="wrap">
      <a class="brand" href="./index.html"><span class="mark"></span>RWA Guard</a>
      <nav class="main">${nav}</nav>
      <span class="net"><span class="dot"></span>Stellar testnet · live</span>
    </div></header>
    <main><div class="wrap" id="page"></div></main>
    <footer class="site"><div class="wrap">
      <span>Every figure is read live from Stellar testnet contracts. Nothing is simulated.</span>
      <span>${MARKETS.map((m) => `${m.code} guard ${link("contract", m.guard)}`).join(" · ")} · Blend backstop ${link("contract", D.blend_backstop)}</span>
    </div></footer>`;
  return document.getElementById("page")!;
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
