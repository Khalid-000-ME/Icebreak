# End-to-end test prompt

Paste everything below the line into a Claude Code session that has the Claude in Chrome extension
connected, with this repository as the working directory.

---

You are the QA lead for **RWA Guard**, in this repository. RWA Guard is a Soroban
contract that acts as the admin of a Blend v2 lending pool. It freezes the pool or puts it on ice when the
issuer of a regulated real-world asset freezes it, claws it back, or lets its NAV go stale. It also only
pays liquidated collateral to liquidators the issuer has approved. Everything runs live on Stellar testnet.

Your job is to find everything that is broken, misleading, missing or weak, prove each finding with
evidence, and fix what you safely can.

## Ground rules
- Read `README.md`, `AGENTS.md`, `deployments/testnet.json` and `deployments/markets/*.json` first. Take the
  contract IDs from those files; never invent one.
- Never invent data, transactions or results. Every claim in your report needs evidence: a screenshot, a
  console line, a command's output, or a stellar.expert / Horizon link.
- Before any on-chain write (an issuer action, a borrow, a sync), ask me first. Never change DELI26's NAV:
  it stays 1.00. DEMO26 is the labelled test bond, and the only market whose NAV may move.
- Never print, log or commit a secret key. Keys live in `~/.config/rwaguard`.
- Stop and ask me if the browser extension fails 2–3 times in a row.

## 1. Build and automated checks
1. `cargo test --workspace`: every test passes with no warnings. Record the count.
2. `cd web && npm ci && npm run build`: succeeds with no TypeScript errors.
3. `sha256sum -c wasm/SHA256SUMS`: every file OK.
4. `bash -n scripts/*.sh scripts/markets/*.sh`: no syntax errors.
5. `git grep -nE "\bS[A-Z2-7]{55}\b"`: no secret keys in tracked files.
6. Read `.github/workflows/*.yml` and check that each step would actually pass on a clean ubuntu runner.

## 2. Browser test (Claude in Chrome)
Start the app with `cd web && npm run dev -- --port 4173` (run it in the background). Open each page in a
new tab, at desktop width and again at about 390 px wide (mobile). Record a GIF of the landing page scroll
and of the Verify run.

For **every page** (`index.html`, `verify.html`, `dashboard.html?m=DELI26`, `dashboard.html?m=DEMO26`,
`activity.html`, `how.html`):
- Read the console. Any error or warning is a finding.
- Read the network requests. Any failed request is a finding; say which.
- Visual check: overlapping text, clipped headings, horizontal scroll on mobile, unreadable contrast, broken
  icons, a layout jump while live data loads, animations that stutter or never stop, content hidden behind
  the fixed header.
- Every link and button: internal links open the right page; explorer links open the matching contract,
  account or transaction. Click every market tab and every carousel dot.
- Every number shown: cross-check at least one per section against the chain (stellar.expert, Horizon, or
  `stellar contract invoke ... --send=no`). A number that doesn't match the chain is a **critical** finding.
- Wording: anything a reader could find inaccurate, exaggerated, or unclear. The rule is that nothing is
  simulated, so flag any placeholder, lorem ipsum, made-up customer or made-up metric.

Page-specific checks:
- **Overview**: the rotating hero word cycles; the live ticker fills with real values; the contract status
  panel shows both pools and both guards; the market cards show real terms (DELI26: 7.6% coupon, matures
  2027-06-30, 100,000 supply, 50% borrow limit); every "Proven on-chain" transaction link opens a successful
  transaction.
- **Verify**: every check finishes; record the pass / attention / fail counts and the time taken. Every
  "fail" is a critical finding: find out why. Click "Run checks again" and confirm it repeats cleanly.
- **Dashboard**: both markets load; the risk factors add up to the score shown; health factor and limit-used
  match the borrower's position; it refreshes every 20 s without flicker. The supply and borrow rates follow
  Blend's rate curve for the shown utilization; the loan calculator's limit, health and liquidation NAV are
  consistent with each other.
- **Activity**: events from both markets, newest first; "guard reacted in N s" badges sit only on status
  changes that followed an issuer action. The replay steps through 8 real transactions (each link opens the
  explorer), and the watcher panel's fastest and average reactions match its rows.
- **How it works**: the diagram and explanations match what the contracts actually do
  (`contracts/guard/src/lib.rs`).

- **Lend & borrow** (`account.html`): *Connect a wallet* opens a picker listing Varial, MetaMask, xBull, LOBSTR, Albedo, Hana and Rabet, with install links for missing ones; the pool banner matches
  the Dashboard's status; typing an amount shows Blend's pre-flight verdict; the Issuer desk lists pending
  approvals and every holder with a working freeze or unfreeze command. With a wallet on Testnet (only if I connect it myself), walk the checklist: fund, swap, lend,
  withdraw, request approval. Never enter a password or approve a wallet prompt for me.

## 3. Live behaviour (only with my OK)
If I agree, prove the real-time path once: start `bash scripts/watcher.sh`, run
`bash scripts/issuer.sh DELI26 freeze --no-sync`, and watch the Dashboard and Activity pages. The pool must
show frozen within about 15 s with no manual sync. Then `unfreeze --no-sync` and watch it return to active.
Record both transaction links and the measured delay.

## 4. Code review
Read the contracts, scripts, watcher and web code. Look for:
- correctness bugs, unchecked errors, and values that could panic or overflow;
- security issues: who can call what, auth checks, admin handover, anything a stranger could abuse;
- dead code, duplicated logic, unclear names, missing comments on non-obvious rules;
- test gaps: any guard rule or error path with no test;
- docs that disagree with the code.

## 5. Gaps
List:
- **Missing**: what a new user or developer expects and can't find (for example a public repo link, a hosted demo URL,
  a demo video, a clear one-line pitch, how to run it in under five minutes).
- **Gaps**: claims that aren't proven, flows that only work on one machine, single points of failure.
- **Features to add**: ranked by user impact divided by effort, each with a one-line build plan.
- **Improvements**: UX, copy, performance, accessibility, code quality.

## 6. Fix, then report
Fix every finding that is safe to fix in code and docs, without on-chain writes. Run section 1 again after
your fixes. Commit with clear messages, but do not push.

Finish with one report:
1. A summary table: finding · severity (critical / major / minor) · page or file · evidence · fixed?
2. Section-by-section results, with GIFs and screenshots.
3. The ranked feature list you didn't build, with effort estimates.
4. Exactly what I need to do myself (for example `gh auth login`, recording the video).
