# Alfred — 4-day MVP plan (Nightshift hackathon)

> **Superseded by [ALFRED_REIMAGINED.md](ALFRED_REIMAGINED.md).** Kept as the log of Days 1–2.

Goal: one end-to-end, **real** run of the README's primary demo scenario —
"a PR stops restoring credits on cancellation" → Alfred analyses the change, picks tests,
runs them in Playwright, reproduces the bug with evidence, writes a bug report, and has
**Tirion** add a regression test. **Omega** orchestrates every stage.

## Current state (checked 2026-12-20)

| Thing | Status |
|---|---|
| `omega` CLI (`@future-agi/omega`, node 22) | Installed. **No model provider configured** (`omega auth status`). |
| `tirion` 0.5.0 | Installed. **Only local Ollama (1 model) configured**, no cloud provider. |
| FlexFit Studio target app | **Not cloned** on this machine. |
| `gh` CLI | Not installed (use GitHub REST + token, or skip GitHub writes). |
| Docker | Running (needed only for the SonarQube stretch goal). |
| This repo | README + LICENSE only, no code. |

**Day-0 blockers:** pick one LLM provider + key and configure it in both tools
(`omega login <vendor> --api-key`, `tirion auth login`). A small local Ollama model will
not reliably produce the structured JSON the agents need.

## What we keep vs. cut

| README feature | MVP |
|---|---|
| Omega orchestration, checkpoints | **Keep** — workflow of 5 stages, durable run store (`--durable --run-store .omega/runs.sqlite`) |
| Tirion coding worker | **Keep** — one task: write a Playwright regression spec in a git worktree |
| Playwright executor + action library | **Keep** — deterministic runner over YAML scenarios, screenshots + trace |
| Change Analyst / QA Planner / Investigator agents | **Keep** — 3 LLM calls with JSON output, nothing more |
| Product Knowledge Graph | **Simplify** — one hand-written `product-profile.yaml` (features → routes, rules, scenario ids) |
| QA memory / scenario library | **Simplify** — YAML files in `qa/targets/flexfit/scenarios/` |
| Persistence (SQLite + Drizzle) | **Cut** — JSON files per run in `runs/<id>/`; Omega's run store does checkpoints |
| GitHub intake | **Simplify** — local `git diff base..head` on the FlexFit clone; ticket = markdown file |
| Jira | **Cut** |
| Bug publishing | **Stretch** — create a GitHub issue on your FlexFit fork via REST |
| SonarQube gate | **Stretch (day 4)** — `sonarqube` docker image + scanner on Alfred's own code |
| Dashboard (Next.js) | **Cut** — CLI output + one static HTML/markdown report |
| Baseline-vs-PR comparison | **Cheap version** — run the same plan on `main` and on the PR branch, diff results (big demo value, little code) |
| Versioned knowledge, webhooks, scheduling, dedupe, flaky tracking, risk scores | **Cut** — mention as roadmap in the pitch |

## MVP workflow (one command)

```
alfred run --target flexfit --base main --head pr/cancel-credits --ticket tickets/cancel-booking.md
```

```mermaid
flowchart LR
  I[Intake: git diff + ticket] --> A[Change Analyst LLM → ChangeContext.json]
  A --> P[QA Planner LLM → TestPlan.json]
  P --> E[Executor: Playwright on base + head → results.json + evidence]
  E -->|any FAIL| D[Investigator LLM: rerun once, classify → bug-report.md]
  D --> T[Tirion: add regression spec in worktree, run it]
  E --> R[report.html]
  T --> R
```

Each arrow is an Omega stage; each stage writes its JSON to `runs/<id>/` so a killed
run resumes from the last finished stage (good 20-second demo moment if time allows).

## Repo layout (single TS package, no monorepo)

```
src/
  cli.ts              # parses args, starts the Omega workflow
  workflow/           # Omega project (from `omega init`), stages wired here
  agents/             # analyst.ts, planner.ts, investigator.ts — prompt + JSON schema each
  qa/actions.ts       # login, goto, bookClass, cancelBooking, readCredits, expect*
  qa/runner.ts        # runs a scenario YAML step-by-step, captures screenshot/trace
  tirion.ts           # spawns `tirion --prompt ... -C <worktree>`, collects diff + test result
  report.ts           # runs/<id>/*.json → report.html
qa/targets/flexfit/
  project.yaml        # baseUrl, test accounts (env refs), repo path
  product-profile.yaml
  scenarios/sanity/*.yaml, scenarios/regression/*.yaml
  tickets/cancel-booking.md
runs/<id>/            # context.json, plan.json, results-base.json, results-head.json, evidence/, bug-report.md, report.html
```

## Day-by-day

### Day 1 (Dec 20–21) — target app + deterministic executor (de-risk first)
1. Configure LLM provider in Omega and Tirion; `omega doctor`, `tirion doctor` green.
2. Clone `Phoenix1531/flexfit-studio` (private), run it locally, seed data, find real routes,
   test accounts, and the cancel-booking procedure.
3. Create branch `pr/cancel-credits` that removes the credit restore on cancel (the planted bug).
4. Write `product-profile.yaml` for Booking, Membership, Waitlist only.
5. Build `qa/actions.ts` + `qa/runner.ts`; write 4 scenarios: member login, schedule loads,
   book class, **cancel restores credit**.
6. **Done when:** runner passes all 4 on `main`, fails "cancel restores credit" on the bug branch, with screenshots.

**Day 1 status (2026-12-20): done.**
- FlexFit cloned at `../flexfit-studio`, runs on :3100 (`.claude/launch.json` → `flexfit`), reseeded before each scenario.
- Bug branch `pr/cancel-credits` (commit `0c0baaa`, pushed to Phoenix1531/flexfit-studio) deletes the credit-refund block in `bookings.cancel`.
- `pnpm qa flexfit [ids...]` → `runs/<ts>/results.json` + per-step screenshots + `trace.zip`.
- main: 3 PASS, `SAN-SCHEDULE-LOADS` FAIL. **Real pre-existing bug:** `/schedule` never renders, because `classes.list` input
  `from: new Date().toISOString()` changes every render (~7 req/s, endless loading). Good demo material.
  `bookClass` books through the API until this is fixed (marked `shortcut:` in `src/qa/actions.ts`).
- pr/cancel-credits: `REG-CANCEL-RESTORES-CREDIT` FAIL at step 7, expected 10 credits, actual 9. ✅

### Day 2 (Dec 22) — Omega workflow + the two planning agents
1. `omega init` into `src/workflow`, read the generated spec/workflow to learn the real API.
2. Change Analyst: diff + ticket + profile → `ChangeContext` (change type, features, rules, candidate scenario ids).
3. QA Planner: ChangeContext + scenario index → `TestPlan` (selected ids + reason each); validate ids exist.
4. Wire intake → analyst → planner → executor (base + head) as Omega stages, durable run store on.
5. **Done when:** one command produces `plan.json` + results for both refs, and planner picks the cancel/credit tests (not everything).

**Day 2 status (2026-12-20): done.** End-to-end run (~5.5 min): REG-CANCEL-RESTORES-CREDIT = `regression`
(base PASS, head FAIL 10→9), others `ok`; the analyst tied the deleted refund block to AC 3 and the planner listed 4 coverage gaps.
`omega workflow get <id> --run-store .omega/workflow-runs.json` shows the 7 steps and 8 checkpoints (good demo beat).
- Omega SDK `@future-agi/omega-core@1.7.0`: `createOmega` + `defineWorkflow` with `toolStep`/`agentStep`;
  each step gets the previous step's output. Durable runs: `FileWorkflowRunStore` in `.omega/workflow-runs.json`, threadId = run id.
- `src/workflow.ts`: intake (git diff, ticket, profile) → `change_analyst` agent → `plan_context` (validate, save)
  → `qa_planner` agent → `execute` (preview base + head, run plan, compare → regression / pre-existing / ok).
- `src/qa/env.ts`: preview per ref = detached worktree in `../flexfit-studio-envs/<ref>` + own SQLite + `next dev`
  (base :3201, head :3202). Checked: head preview up in ~60s, `REG-CANCEL-RESTORES-CREDIT` FAIL, server stopped.
- Model: Tirion's OpenAI-compatible endpoint (router.weaveos.com, `claude-opus-4-8`). Key in `ALFRED_API_KEY` (`.env`); Omega CLI provider `weaveos` reads the same env var.
- Run: `pnpm alfred flexfit --head pr/cancel-credits --ticket tickets/cancel-booking.md`

### Day 3 (Dec 23) — Investigator + Tirion
1. Investigator: on FAIL rerun once (clean context), feed failed step + screenshot path + console/network errors + ticket → classify (regression / product defect / test defect / env) + `bug-report.md` (steps, expected vs actual, commit SHA, evidence links).
2. Tirion stage: create worktree of the FlexFit fork, `tirion --prompt` with the bug report → adds a Playwright/Vitest regression test; Alfred runs it and records pass/fail on base and head.
   Call it through `omega subagent run --command tirion ...` so the delegation is visible in Omega.
3. `report.html`: change summary, plan with reasons, base-vs-head table, bug report, Tirion diff.
4. **Done when:** full run from one command, no manual steps, ~3–5 minutes.

### Day 4 (Dec 24) — demo hardening
1. Run the full demo 3× from clean state; fix flakiness (fixed seed data, timeouts).
2. Record a backup video of a good run.
3. Stretch, in order: GitHub issue on the fork → SonarQube on Alfred's code → kill-and-resume demo.
4. Update README "Project status" with what is real vs roadmap; 3-slide pitch (problem, live demo, roadmap).

## Risks
- **Omega workflow API unknown** — docs and `omega init` output must be read on day 2 morning. Fallback: a plain TS pipeline that calls `omega run --spec` per agent stage, still using Omega's durable run store.
- **FlexFit may not run cleanly / may lack credits logic** — check on day 1 first thing; if the rule doesn't exist, plant both the feature and the bug, or pick another rule (duplicate booking).
- **LLM picks wrong tests** — constrain the planner to scenario ids from the index; fall back to profile-linked scenarios.
- **Time** — Day 1 executor is the foundation; if it slips, cut baseline comparison and Tirion-via-Omega (call Tirion directly).
