# Alfred — the nightly QA team

**Developers move tickets to "Ready for QA". Alfred tests them overnight and leaves a report in the morning.**

Every night Alfred picks up the Jira tickets in *Ready for QA*, finds each ticket's pull request, works out which
user flows the change touches, and tests them in a real browser on the QA environment against staging. Real bugs
become Jira bugs with reproduction steps and screenshots; tickets move to Done or back to In Progress. Tirion then
writes new regression tests for the bugs it found and the acceptance criteria nobody tests yet. Alfred stays on duty
through the night, checking Jira every 10 minutes for urgent fixes that turn *Ready for QA* late. In the morning the
team gets a report in Jira and as an HTML page.

Built for the [WeMakeDevs Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift) with **Omega**
(orchestration) and **Tirion** (coding agent). The product under test is
[FlexFit Studio](https://github.com/Phoenix1531/flexfit-studio), a gym booking app deployed on Railway and analysed
by SonarQube Cloud.

## What the agents do

| Agent | Runs on | Job |
|---|---|---|
| **Change Analyst** | Omega agent step | Reads the ticket, the PR diff and the product map; names the features and business rules the change touches |
| **QA Planner** | Omega agent step | Picks scenarios from the regression library (only ones that exist) and lists acceptance criteria no scenario covers |
| **Investigator** | Omega agent step | Judges every failure: a real regression, a defect already on main, another change on QA, a test problem or the environment; writes the bug title, impact and the likely cause from the diff |
| **Suite curator (Tirion)** | Omega workflow, Tirion in a git worktree | Writes a new scenario that reproduces each confirmed bug, and coverage scenarios for untested acceptance criteria |

The rest is plain code that the Omega workflows call: Playwright runs the scenarios, the Jira, GitHub, SonarQube and
Railway integrations read and write the outside world.

## One night

```
Omega schedule tick (every 10 min, systemd)  ──  due? ──►  night
  1. Jira: tickets in Ready for QA (the list is fixed for the night)
  2. GitHub: each ticket's PR          ── none ─────────────► comment, skip
  3. Railway: is the PR deployed on QA? ── no ──────────────► comment, stays Ready for QA
  4. Omega workflow `alfred-qa-job`, checkpointed after every step:
       intake → change analyst → plan context → QA planner → execute (staging vs QA, Playwright)
       → SonarQube gate → investigator → Jira (bugs, comment, Done / In Progress)
  5. Tirion jobs (Omega workflow `alfred-suite-curator` each): bug reproductions, then coverage
  6. On duty: every 10 min, test tickets that newly turned Ready for QA (steps 2–5) until the duty window ends
  7. Reports: report-alfred.html + one Jira "night report" issue with the HTML attached
```

**How a ticket is judged.** Every chosen scenario runs on staging (main) and on QA (the change), with the test data
reset before each one. A failure on QA is rerun once.

| Staging | QA | Verdict | In Jira |
|---|---|---|---|
| pass | pass | ok | ticket → Done |
| pass | fail, fails again | regression | bug filed (no duplicates), ticket → In Progress |
| pass | fail, then pass | flaky | no bug, needs review |
| fail | fail | already broken on main | separate bug, not blamed on this PR |
| any | any + SonarQube gate failed | quality gate | ticket → In Progress with the Sonar issues |

**Tirion's work is checked, never trusted.** It may only add scenario files. A coverage scenario must pass on QA; a
bug reproduction must fail on QA *and* pass on staging. Everything else is rejected and reported.

## Crash safety (the pull-the-plug test)

- `runs/<night>/night.json` is saved after every ticket and every Tirion job; every Omega workflow is checkpointed
  after every step in `.omega/workflow-runs.json`.
- Starting Alfred again, by hand or by the schedule tick, **continues the unfinished night**: finished tickets and
  Tirion jobs are skipped; a ticket cut off mid-way resumes from its last Omega checkpoint with `resumeWorkflow`
  (only the step that was running repeats, as in Omega's crash-safe workflow recipe).
- Steps that repeat are safe to repeat: test data is reset per scenario and Jira bugs are deduplicated by label.
- A lock stops two nights running at once; the schedule tick restarts a killed night within 10 minutes.
- Every step is written to `runs/<night>/run.log` with a timestamp, and every restart is listed in the report.

## Setup

Requirements: Node.js 22, pnpm, `gh` (logged in), [Tirion](https://tirion.dev) and the
[Omega](https://github.com/future-agi/omega) packages (`@future-agi/omega-core`, installed by pnpm), a Jira Cloud
project, a SonarQube Cloud project for the target app, and the target app deployed to staging and QA.

```bash
pnpm install
pnpm exec playwright install chromium
cp .env.example .env        # fill in the model, Jira, SonarQube and reset-token values
pnpm jira:check             # Jira is reachable
pnpm typecheck
```

The target lives in `qa/targets/flexfit/`: `project.yaml` (repo, URLs, test accounts, SonarQube key),
`product-profile.yaml` (features → flows → rules → scenarios) and `scenarios/` (the regression library).
The test-data reset endpoint (`POST /api/test/reset`, bearer `ALFRED_RESET_TOKEN`) exists only on staging and QA.

## Run it

```bash
pnpm alfred:night --hours 6.5          # a night now, on duty for late tickets for 6.5 hours
pnpm alfred:night                      # same command after a kill or power cut: continues the night
pnpm alfred:nightly --now              # one Omega schedule tick, forcing tonight's run
pnpm alfred:install-service            # systemd timer: Omega schedule tick every 10 min and at boot
pnpm alfred:report [runs/<night>] [--jira]   # rebuild the reports (and post to Jira)
pnpm alfred:curate [runs/<night>]      # only the Tirion step for a finished night
pnpm qa flexfit [scenario ids]         # run scenarios against the local app
pnpm seed:demo --reset                 # demo: tickets and PRs in Jira/GitHub, old Alfred bugs closed
```

Other options for `alfred:night`: `--poll-min 10`, `--only KAN-4,KAN-8`, `--no-suite`, `--suite-pr` (open a PR per
validated Tirion batch), `--new` (start a fresh night), `--resume-only`.

The nightly schedule is `nightly.schedule.json` (Omega `OmegaDurableTaskSchedule`, daily at 23:00 IST, 6.5 hours
on duty). Omega's planner decides when a night is due and queues each night once, however often the tick fires.

## Output

- `runs/<night>/run.log` — every step, timestamped (kept in git as the run record)
- `runs/<night>/night.json` — the night's state and results (kept in git)
- `runs/<night>/report-alfred.html` — the morning report: summary, needs attention, tickets, bugs with staging vs
  QA screenshots and likely cause, code quality, new tests, product knowledge, **what went wrong with Alfred**
- Jira: bugs, comments, transitions, and one report issue per night with the HTML attached

## Safety

- Alfred never tests production: only hosts named as a test environment (`staging`, `qa`, `preview`, localhost).
- The reset endpoint does not exist on production and needs a token elsewhere.
- Tirion can add tests, never change code; Alfred re-runs everything it writes.
- Ambiguous results go to a human (needs review) instead of becoming bugs.

## Tools used

| Tool | Used for |
|---|---|
| **Omega** (`@future-agi/omega-core`) | Agents, the two workflows, checkpoints and resume, the nightly schedule planner |
| **Tirion** | Writes Alfred's regression scenarios every night (bug reproductions and coverage), in isolated worktrees |
| **SonarQube Cloud** | Quality gate on every FlexFit PR; a failing gate sends the ticket back |
| **Claude Code** | Used to write most of Alfred's own source code and the FlexFit demo features during the hackathon |
| Playwright | Browser tests |
| Jira Cloud (REST v3) | Tickets, bugs, reports. `src/integrations/jira-mcp.ts` is ready for the Atlassian Remote MCP server, which refused Jira calls for this site |
| GitHub (`gh`) | PRs and diffs |
| Railway | FlexFit production, staging and QA environments |
| weaveos (OpenAI-compatible router) | Model endpoint for Omega's agents (`claude-opus-4-8`) |

## Repository

```
src/night.ts            the night: tickets, Tirion, on-duty polling, reports
src/workflow.ts         Omega workflow alfred-qa-job (one ticket)
src/curator.ts          Omega workflow alfred-suite-curator (one Tirion job)
src/durable.ts          checkpointed runs and resume
src/agents/             Change Analyst, QA Planner, Investigator
src/qa/                 Playwright actions, scenario runner, environments
src/integrations/       Jira, GitHub, SonarQube
src/report/             report model, HTML themes, Jira report
scripts/nightly.ts      Omega schedule tick
qa/targets/flexfit/     product map, scenarios, demo tickets
docs/VISION.md          the full product vision
```
