# Alfred Reimagined: the nightly QA team

> **Priority plan, from 2026-12-20.** It replaces `MVP_PLAN.md`, which is kept only as a log of Days 1–2.

## The idea in one paragraph

Every night, Alfred (orchestrated by **Omega**) picks up every Jira ticket marked **Ready for QA**.
It finds the GitHub PR linked to each ticket and uses its product knowledge to work out which user flows
the change touches. It then tests those flows in a real browser with **Playwright**. When something breaks,
it writes reproducible bugs into **Jira (via MCP)**. It moves each ticket forward (passed → Done) or back
(failed → In Progress), and updates the sanity/regression suites with **Tirion**.
In the morning the team opens an **F1-style race report** of the night.

```
 23:00  Omega cron starts the Alfred nightly QA run
   │
   ├─ 1. Jira MCP ─────────► tickets in "Ready for QA" (+ description, AC, comments)
   ├─ 2. GitHub (gh) ──────► linked PR for each ticket (branch, diff, base)
   ├─ 3. For each ticket (Omega map step, one "lap" per ticket):
   │      a. Change Analyst + Product Knowledge → affected flows
   │      b. QA Planner → tests to run (existing + new ones for the AC)
   │      c. Playwright on base vs PR preview → PASS / FAIL / BLOCKED
   │      d. Investigator → confirm the failure, write repro steps + evidence
   │      e. Jira MCP → create Bug (linked to ticket), move ticket Done / back to In Progress
   │      f. Tirion → add/update regression scenario in the suite (PR to Alfred repo)
   └─ 4. Morning report: F1 race dashboard (HTML) + summary comment on each ticket
 08:00  Team opens the race report
```

## What we keep vs. change

| Built in Days 1–2 | Status in the new plan |
|---|---|
| Playwright action library + YAML scenarios + evidence | ✅ Keep as is |
| Preview per git ref (worktree + own DB + port) | ✅ Keep; ref = the PR branch, base = the PR's base branch |
| Change Analyst + QA Planner agents | ✅ Keep; input becomes Jira ticket + PR instead of a local file |
| Omega workflow with checkpoints | 🔁 Becomes a **per-ticket subworkflow** inside a **nightly parent workflow** |
| CLI `--head --ticket` | 🔁 Stays as a dev/debug entry point. The real entry is `pnpm alfred night` |
| Product profile YAML | 🔁 Grows into a small **knowledge graph** (features → flows → routes → rules → scenarios) |
| Bug report as a file | ❌ Replaced by **Jira bugs via MCP** |
| Plain report | ❌ Replaced by the **F1 race dashboard** |

## The night, step by step (what each piece does)

| # | Step | Tool | Output |
|---|---|---|---|
| 1 | **Pit wall briefing**: fetch tickets with JQL `project = FLEX AND status = "Ready for QA"` | Jira MCP | ticket list |
| 2 | **Grid**: link each ticket to its PR (Jira dev-panel link → PR URL in description → branch/title containing the key) | `gh` | ticket ↔ PR, or "no PR" = BLOCKED |
| 3 | **Race strategy**: affected flows from diff + AC + knowledge graph | Omega agent | ChangeContext |
| 4 | **Setup**: pick existing scenarios, and draft new ones for uncovered AC using only known actions | Omega agent | TestPlan |
| 5 | **Laps**: run the plan on base and PR previews | Playwright | results + screenshots + trace |
| 6 | **Stewards**: rerun each failure once, classify (regression / pre-existing / test defect / env), write repro steps | Omega agent | confirmed findings |
| 7 | **Penalties**: create Jira Bug with repro steps, expected vs actual, PR + commit SHA, screenshots; link it to the ticket; no duplicates (search first) | Jira MCP | bug keys |
| 8 | **Result**: ticket passed → **Done**; failed → **In Progress** + comment with bug links | Jira MCP | transitions |
| 9 | **Car upgrades**: Tirion adds/updates regression scenarios for new bugs and new features, in a worktree, opens a PR to Alfred | Tirion | suite PR |
| 10 | **Race report**: dashboard HTML + JSON of the night | Alfred | `reports/night-<date>.html` |

Safety rules (from the original README, still apply): never test production; idempotent Jira writes
(keyed by ticket + PR SHA + scenario); a failed test is never weakened to go green; ambiguous AC → "needs review", not a bug.

## The F1 race report (the morning dashboard)

One self-contained HTML page with a dark, carbon-fibre-and-neon look that's fun to read:

- **Race header**: "Alfred GP: 21 Dec", track = FlexFit, start/finish time, total laps (tickets).
- **Podium / results board**: each ticket is a driver/car. Position = outcome
  (🏁 Done, 🟡 needs review, 🔴 DNF = bugs found, ⚫ DNS = no PR / blocked).
- **Lap timing table**: per ticket: scenarios run, pass/fail per lap, time taken, sector colours (purple/green/yellow like F1 timing).
- **Penalties (bugs) feed**: like a race-control message ticker: "🚩 FLEX-12 — Credits not restored on cancel — 5s penalty", each linking to Jira.
- **Telemetry**: credits expected vs actual, base vs PR side by side, screenshot thumbnails.
- **Pit stop log**: test suite changes made by Tirion (+ new scenarios, updated ones).
- **Championship standings**: running totals across nights (bugs found, tickets closed, suite size).

## FlexFit upgrades (so the demo has a real "night" of work)

Goal: 4–5 realistic tickets in Jira, each with its own PR, so one night shows every outcome.

| Ticket | PR does | Expected night result |
|---|---|---|
| KAN-4 Cancel booking from dashboard | PR #1 removes the credit refund (planted bug) | 🔴 bug KAN-5, back to In Progress |
| KAN-6 Schedule stuck on "Loading" | PR #2 fixes the real infinite-refetch bug | 🏁 Done |
| KAN-7 Search the schedule | PR #3 (on top of #2) adds search, works | 🏁 Done (Tirion adds a search scenario, Dec 23) |
| KAN-8 Make booking faster | PR #4 drops the duplicate-booking check (planted bug) | 🔴 bug created |
| KAN-9 Membership card polish | no PR | ⚫ blocked, flagged in report |

The waitlist bug was swapped for the duplicate-booking one: it is testable with one action and reads clearly on stage.
Plus a light UI polish on FlexFit (hero, class cards, credits badge) so screenshots look good on stage.

## Schedule (demo on Dec 24)

| When | Focus | Done when |
|---|---|---|
| **Dec 20 (tonight)** | Plan ✅. Commit Days 1–2. Jira MCP connected (you) and a smoke test (list issues, create comment). | Alfred can read a FLEX ticket through MCP |
| **Dec 21** | **Night workflow core**: Jira intake → PR mapping → per-ticket subworkflow (reuse Day 2) → Jira bug + transition + comment | `pnpm alfred night` turns 1 ticket into 1 Jira bug |
| **Dec 22** | **FlexFit upgrades**: fix-schedule PR, search feature PR, waitlist-bug PR, UI polish; create the 5 Jira tickets; Investigator agent; knowledge-graph YAML | a full night over all 5 tickets works |
| **Dec 23** | **Tirion suite updates** + **F1 race report** + Omega cron (`omega serve` + `omega deploy cron create`, fallback: system cron calling `pnpm alfred night`) | morning report opens with real data |
| **Dec 24** | Rehearse 3× from clean state, record backup video, pitch slides | demo-ready |

## Progress

**Dec 21 core: done.** `pnpm alfred:night` → Jira REST (MCP blocked, see below) finds Ready-for-QA tickets →
`gh` finds the PR → per-ticket Omega workflow (intake → analyst → planner → base-vs-PR Playwright → `jira_report`)
→ bug with repro steps + screenshot, linked to the ticket (deduped by label), result comment, ticket → Done / In Progress.
First real night: KAN-4 (PR #1) → regression → bug KAN-5, KAN-4 back to In Progress, ~2.5 min per ticket.

**Dec 22: done.** 4 FlexFit PRs + 5 KAN tickets seeded (`pnpm seed:demo`). Knowledge graph adds features → flows →
rules → scenarios (`product-profile.yaml`). New scenario REG-NO-DUPLICATE-BOOKING. Investigator: every PR failure is
rerun once (not reproduced → `flaky`), then an Investigator agent classifies it and writes title/severity/impact/cause;
only confirmed defects become Jira bugs. Light FlexFit UI polish moved to Dec 24 if time allows.
Demo tickets live in `qa/targets/flexfit/demo-tickets.yaml`; `pnpm seed:demo` creates tickets + PRs and moves them to Ready for QA.

**Dec 23: done (with notes).** `pnpm alfred:night` now ends with the Tirion suite curator and the F1 race report
(`runs/night-*/report-f1.html` and `report-alfred.html`, `pnpm alfred:report` to rebuild). Full run: 5 tickets + Tirion ≈ 40 min.
- Tirion (Omega workflow `alfred-suite-curator`): one job per night, in its own worktree, against one shared PR preview;
  writes scenario YAML only (search actions are Alfred's). Alfred re-validates: only `qa/` may change, every new scenario
  must PASS on the PR. Best result: 2 KAN-7 search scenarios covering 6 of 7 AC, all PASS. Tirion needs ~20 min.
- Tirion quirks worked around: headless runs block localhost unless `--allow-network=localhost`; `@file` prompts outside
  the worktree make it treat that folder as the project; its `read_slice` tool fails on YAML ("PDF path"), so it reads with `cat`.
- Suite PRs need Alfred's `main` on GitHub first (`--suite-pr`); until then the validated branch stays local.
- Nightly trigger: `pnpm alfred:schedule [23:00] [--now]`. Omega cron needs Alfred packaged as an Omega Studio project (stretch).

## Cuts (and what we say in the pitch)

- **SonarQube**: only if Dec 23 finishes early.
- **Exploratory AI browsing**: scenarios stay in YAML; the planner can only combine known actions (safer, repeatable).
- **Versioned knowledge graph, flaky-test history, webhooks**: roadmap slide.
- **Parallel tickets**: run one after another (each run is ~3 min; 5 tickets ≈ 15–20 min, fine for a night).

## Jira connection

Atlassian's official Remote MCP server (`https://mcp.atlassian.com/v2/mcp`), Basic auth with a personal API token
(`src/integrations/jira.ts`). Settings in `.env`: `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`, `JIRA_PROJECT_KEY`.
The org admin must enable API-token auth in the Rovo MCP server settings. Check with `pnpm jira:check`.

**Jira access is REST for now** (`src/integrations/jira.ts`, scoped token via api.atlassian.com):
the MCP server lists tools but refuses every Jira call for this site. `src/integrations/jira-mcp.ts` is ready to swap back.

Checked 2026-12-20: project **KAN** ("Flexfit") on flexfit67; statuses To Do → In Progress → Ready for QA → Done;
issue types Epic/Task/Story/Subtask (**no Bug type yet**). The MCP server needs a **scoped** API token
(a classic token signs in but every Jira tool is refused: "Cloud id … isn't explicitly granted").
MCP tools used: `searchJiraIssuesUsingJql`, `getJiraIssue`, `createJiraIssue`, `transitionJiraIssue`,
`addOrEditJiraIssueComment` (all take `cloudId` = site hostname).

## What I need from you

1. **Jira MCP**: connect it and tell me how it runs (command/URL) and the project key (e.g. `FLEX`).
2. **Jira workflow status names**: exactly "Ready for QA", "In Progress", "Done"? And can bugs be issue type "Bug"?
3. Confirm PR linking: put the PR URL in the ticket (or the Jira GitHub app), and use the ticket key in branch names (`FLEX-1-cancel-credits`).
