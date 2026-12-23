import { layout, reveal } from "../lib/layout";
import { runAll, Check, Verdict } from "../lib/verify";
import sums from "../../../wasm/SHA256SUMS?raw";

const page = layout("verify.html");
page.innerHTML = `
  <div class="page-head">
    <div><div class="eyebrow">Don't trust, verify</div><h1>Verify</h1>
    <p class="lede" style="margin:0">Every claim this project makes, re-checked now from your browser against Stellar
    testnet RPC and Horizon. Live chain data is compared with references you can check yourself: the published wasm hashes in <code>wasm/SHA256SUMS</code> and the IDs in <code>deployments/</code>.</p></div>
    <button class="btn primary" id="rerun">Run checks again <span class="arr">↻</span></button>
  </div>
  <div class="score reveal" id="score"></div>
  <div id="groups"></div>
  <details class="card section"><summary><span class="chev">▸</span> <b>wasm/SHA256SUMS</b> <span class="muted small">· the reference hashes the code checks use, as bundled in this site</span></summary>
    <pre class="small" style="overflow-x:auto;margin:12px 0 0">${sums.trim().replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</pre>
    <p class="small muted">Each is the SHA-256 of a Blend v2 or comet wasm file exactly as installed on testnet. The check compares it with the hash the contract is running, read from the chain.</p></details>
  <p class="small muted" style="margin-top:32px"><b>Pass</b>: the chain matches the claim. <b>Attention</b>: a live state
  the guard is designed to react to (for example an issuer freeze in progress), not a bug. <b>Fail</b>: the chain contradicts the claim.</p>`;

const ORDER = ["Blend protocol", "DELI26", "DEMO26", "Live runs"];
const LABEL: Record<Verdict, string> = { pass: "Pass", attention: "Attention", fail: "Fail" };
const TONE: Record<Verdict, string> = { pass: "ok", attention: "warn", fail: "bad" };

let results: Check[] = [];
let started = 0;

function render(done: boolean) {
  const groups = [...new Set([...ORDER, ...results.map((r) => r.group)])].filter((g) => results.some((r) => r.group === g));
  document.getElementById("groups")!.innerHTML = groups
    .map(
      (g) => `<section class="vgroup"><h3>${g}</h3>${results
        .filter((r) => r.group === g)
        .map(
          (r) => `<div class="vrow"><span class="pill ${TONE[r.verdict]}">${LABEL[r.verdict]}</span>
            <div><b>${r.claim}</b><div class="small muted">${r.evidence}</div></div></div>`,
        )
        .join("")}</section>`,
    )
    .join("") + (done ? "" : `<div class="loading">Reading the chain</div>`);
  const n = (v: Verdict) => results.filter((r) => r.verdict === v).length;
  document.getElementById("score")!.innerHTML = `
    <div><div class="v">${n("pass")}<small>/${results.length}</small></div><div class="l">claims verified</div></div>
    <div><div class="v">${n("attention")}</div><div class="l">need attention</div></div>
    <div><div class="v">${n("fail")}</div><div class="l">failed</div></div>
    <div><div class="v">${done ? ((performance.now() - started) / 1000).toFixed(1) + "s" : "…"}</div><div class="l">${done ? "to check everything" : "checking"}</div></div>`;
  reveal();
}

let runId = 0; // "Run checks again" mid-run: results from the older run are dropped, not mixed in
async function run() {
  const id = ++runId;
  results = [];
  started = performance.now();
  render(false);
  await runAll((cs) => {
    if (id !== runId) return;
    results.push(...cs);
    render(false);
  });
  if (id === runId) render(true);
}
document.getElementById("rerun")!.addEventListener("click", run);
run();
