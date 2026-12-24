<p align="center">
  <img src="docs/assets/logo.png" width="260" alt="Alfred logo">
</p>

<h1 align="center">Alfred</h1>

<p align="center">
  <b>Your QA team clocks in when you clock out.</b><br>
  An autonomous, crash-proof AI QA workforce that tests every ticket overnight, files the bugs, grows its own regression suite, and has a briefing on your desk by morning.
</p>

<p align="center">
  <a href="https://www.loom.com/share/69b3f63e9a3b4b04b53a74f77926af78"><b>Demo video</b></a> ·
  <a href="https://phoenix1531.github.io/Alfred-AI_QA_Workforce/"><b>Website</b></a> ·
  <a href="https://phoenix1531.github.io/Alfred-AI_QA_Workforce/report/"><b>Morning report</b></a> ·
  <a href="#see-it-work">See it work</a> ·
  <a href="#how-a-night-works">How a night works</a> ·
  <a href="#run-alfred">Run Alfred</a>
</p>

<p align="center">
  <img alt="Omega" src="https://img.shields.io/badge/orchestrated_by-Omega-C9A75E?style=flat-square&labelColor=0B0D10">
  <img alt="Tirion" src="https://img.shields.io/badge/tests_written_by-Tirion-C9A75E?style=flat-square&labelColor=0B0D10">
  <img alt="SonarQube" src="https://img.shields.io/badge/quality_gate-SonarQube-C9A75E?style=flat-square&labelColor=0B0D10">
  <img alt="Playwright" src="https://img.shields.io/badge/browser-Playwright-C9A75E?style=flat-square&labelColor=0B0D10">
  <img alt="Jira" src="https://img.shields.io/badge/works_in-Jira-C9A75E?style=flat-square&labelColor=0B0D10">
  <a href="https://sonarcloud.io/summary/new_code?id=Phoenix1531_Alfred-AI_QA_Workforce"><img alt="Quality Gate" src="https://sonarcloud.io/api/project_badges/measure?project=Phoenix1531_Alfred-AI_QA_Workforce&metric=alert_status"></a>
</p>

<p align="center">
  <a href="https://www.loom.com/share/69b3f63e9a3b4b04b53a74f77926af78"><img src="docs/assets/demo-thumb.jpg" width="720" alt="Watch the 3-minute Alfred demo"></a><br>
  <sub>▶ Watch the 3-minute demo: a night on duty, a pulled plug, and the morning report</sub>
</p>

---

## The problem

AI made developers 10× faster. QA didn't get the memo.

Pull requests now land faster than any human can verify them. Tickets pile up in **Ready for QA**. Regressions slip
into release branches because nobody had time to re-test the flow the change quietly broke. The bottleneck of modern
software is no longer writing code; it's **knowing the code works**.

## Meet Alfred

Alfred is not a test runner. It's a **QA workforce**: a team of AI agents that does what a senior QA engineer does,
every night, without being asked.

> 🌙 **11 PM.** You log off. Alfred clocks in.
> It reads every ticket in *Ready for QA*, finds the pull request behind it, works out which user flows the change
> can break, and tests them in a real browser, comparing the change against production-like staging.
>
> 🐞 **A bug?** It proves it twice, writes the reproduction steps, attaches the screenshot, names the line of the
> diff that caused it, files it in Jira and sends the ticket back to the developer.
>
> 🧠 **Then it gets smarter.** Tirion, its coding agent, writes a brand-new regression test for every bug it caught,
> and Alfred only keeps the test if it really catches the bug.
>
> ☕ **7 AM.** Your team opens a briefing: what shipped, what broke, why, and what to do first.

**Pull the plug in the middle of the night, and Alfred picks up exactly where it stopped. Nothing is lost. Nothing
is done twice.**

## What Alfred can do

| | |
|---|---|
| 🎫 **Owns the QA queue** | Picks up every *Ready for QA* ticket in Jira on its own, maps it to its GitHub PR, and stays on duty all night, so an urgent fix moved to QA at 2 AM is tested by 2:10 |
| 🧭 **Understands the change** | Reads the ticket, the acceptance criteria and the diff against a living product map (features → flows → business rules → tests) to know what could break, not just what changed |
| 🌐 **Tests like a user** | Drives a real browser through real flows on Railway QA and staging side by side, with screenshots, traces, console and network errors for every step |
| 🔬 **Thinks like an investigator** | Reruns every failure, separates real regressions from flaky tests and from bugs that were already on main, and even recognises when a *different* PR deployed on QA is the real culprit |
| 🛡️ **Enforces code quality** | Reads SonarQube's quality gate on every PR; a failing gate sends the ticket back, even when every browser test passed |
| 🧾 **Files bugs developers love** | Observable titles, numbered repro steps, expected vs actual, screenshot, likely cause with confidence, linked to the exact lines of the PR diff; never a duplicate |
| 🔁 **Moves the work forward** | Passed → **Done**. Broken → back to **In Progress**. Unclear → left for a human, with the reason |
| 🧬 **Grows its own test suite** | Tirion writes a new regression test for every confirmed bug and every untested acceptance criterion; Alfred validates each one on QA *and* staging before keeping it |
| 💥 **Survives anything** | Every step is checkpointed in Omega. Kill it, reboot, pull the power: it resumes from the last finished step, automatically |
| ☕ **Briefs the team** | A morning report (in Jira and as a polished HTML briefing) with what needs attention first, side-by-side screenshots, and an honest section on what went wrong with Alfred itself |

## See it work

A real night on [FlexFit Studio](https://github.com/Phoenix1531/flexfit-studio), a gym booking app on Railway:

```text
17:49  🌙 Alfred nightly QA run started (Omega schedule epoch alfred-night-20261223T121930Z); on duty for 6 hours
17:49  📋 5 ticket(s) in Ready for QA: KAN-4, KAN-6, KAN-7, KAN-8, KAN-9
17:52  KAN-4 · FAILED · bugs KAN-36 · ticket → In Progress       ← credits not refunded on cancel
17:53  KAN-6 · PASSED · ticket → Done
17:54  KAN-7 · PASSED · ticket → Done
17:57  KAN-8 · FAILED · bugs KAN-37 · ticket → In Progress       ← duplicate booking accepted
17:57  KAN-9 · not tested: no linked pull request
18:00  Tirion KAN-36 · validated: REG-CANCEL-REFUNDS-ONE-CREDIT  ← new test: fails on QA, passes on staging
18:04  Tirion KAN-37 · validated: REG-NO-DUPLICATE-AFTER-CANCEL
18:30  No new tickets in Ready for QA · next check 18:40
```

**Five tickets triaged, two regressions caught with root causes, two new regression tests written and proven, in
under 15 minutes. Then it kept watch all night.**

- ⏱️ ~3 minutes from ticket to verdict
- 🔁 0 finished steps repeated after a hard kill (`kill -9` mid-test, resumed automatically by the schedule)
- 🎯 Regressions blamed on the right PR, even with 9 PRs deployed on the same QA environment
- 🧪 Every Tirion test proven against both environments before it's kept

## How a night works

```mermaid
flowchart LR
  A[🌙 Omega schedule<br/>tonight is due] --> B[🎫 Jira<br/>Ready for QA]
  B --> C[🔗 GitHub<br/>find the PR]
  C --> D[🚀 Railway<br/>is it on QA?]
  D --> E[🧠 Omega workflow<br/>per ticket]
  E --> F[🧬 Tirion<br/>new regression tests]
  F --> G{🕯 On duty<br/>new tickets?}
  G -- every 10 min --> B
  G -- morning --> H[☕ Briefing<br/>Jira + HTML]
```

Inside each ticket, one **Omega workflow**, checkpointed after every step:

```mermaid
flowchart LR
  I[Intake] --> CA[Change Analyst 🤖] --> P[QA Planner 🤖] --> X[Execute<br/>staging vs QA] --> S[SonarQube gate] --> V[Investigator 🤖] --> J[Jira]
```

| Staging | QA | Verdict | Alfred does |
|---|---|---|---|
| ✅ | ✅ | ok | ticket → **Done** |
| ✅ | ❌ ❌ (rerun) | **regression** | bug filed, ticket → **In Progress** |
| ✅ | ❌ ✅ | flaky | no bug, human review |
| ❌ | ❌ | already on main | separate bug, PR not blamed |
| any | any + ❌ SonarQube | quality gate | ticket → **In Progress** |

## The crew

| Agent | Role |
|---|---|
| 🤖 **Change Analyst** | Turns a diff and a ticket into "these features and business rules are at risk" |
| 🤖 **QA Planner** | Picks the right tests from the regression library and spots acceptance criteria nobody tests |
| 🤖 **Investigator** | Decides what every failure really is and writes the bug a developer can fix in minutes |
| 🛠️ **Tirion** | The coding agent: writes new regression scenarios in an isolated worktree, every night |
| 🦇 **Mr. Fox (SonarQube)** | Inspects the code itself; a failing quality gate stops the ticket |
| 🎩 **Alfred** | Runs the household: schedules the night, keeps watch, recovers from crashes, briefs the team |

## Built to be trusted

- **Never touches production.** Only hosts named as test environments; the data-reset endpoint doesn't exist on prod.
- **Never trusts an AI blindly.** Tirion's tests are re-run by Alfred on both environments; the planner can only pick real tests; the investigator must cite the diff.
- **Never cries wolf.** Failures are reproduced before they become bugs; flaky and unclear results go to a human.
- **Never repeats itself.** Omega checkpoints every step; Jira writes are deduplicated; a lock keeps one night at a time.
- **Always shows its work.** A timestamped log of every step, and a report section on its own failures.

## Run Alfred

> **Using Alfred on your own app?** This branch is the hackathon submission, wired to the FlexFit demo.
> The plug-and-play version (any repo, Jira · Azure DevOps · GitHub Issues · Linear, Vercel/Netlify/Cloudflare
> previews, Slack/Teams reports, `alfred init`/`map`/`onboard`) and its full setup and configuration guide live on the
> [`plug-and-play` branch](https://github.com/Phoenix1531/Alfred-AI_QA_Workforce/tree/plug-and-play#use-alfred-on-your-repo)
> ([pull request #1](https://github.com/Phoenix1531/Alfred-AI_QA_Workforce/pull/1)).

The hackathon setup:

```bash
pnpm install && pnpm exec playwright install chromium
cp .env.example .env                 # model, Jira, SonarQube, reset token
pnpm alfred:install-service          # Omega schedule tick every 10 min + at boot (systemd)
pnpm alfred:nightly --now            # start tonight's run now
tail -F runs/night-*/run.log         # watch Alfred work
```

| Command | Does |
|---|---|
| `pnpm alfred:nightly [--now]` | One Omega schedule tick: runs tonight if due, resumes an interrupted night |
| `pnpm alfred:night --hours 6` | A night by hand, on duty for 6 hours (`--only`, `--no-suite`, `--suite-pr`, `--new`) |
| `pnpm alfred:report [night] [--jira]` | Rebuild the briefing, optionally post it to Jira |
| `pnpm alfred:curate [night]` | Only Tirion's suite work for a finished night |
| `pnpm qa flexfit [ids]` | Run scenarios by hand |
| `pnpm seed:demo --reset` | Demo tickets and PRs in Jira/GitHub |

Point Alfred at your own app in `qa/targets/<app>/`: `project.yaml` (repo, staging and QA URLs, SonarQube key),
`product-profile.yaml` (the product map) and `scenarios/` (the regression library Alfred and Tirion maintain).

## Where Alfred goes next

- 🗺️ **Self-mapping products**: Alfred explores a new app and writes its own product map and first test suite.
- 🔍 **Exploratory testing**: beyond scripted flows, agents that hunt for bugs like a curious user.
- ⚡ **Parallel crews**: a fleet of Alfreds testing every PR the moment it lands, not just at night.
- 🔧 **Fix proposals**: Tirion drafts the fix for the bug Alfred found; nothing merges until tests and SonarQube agree.
- 🧠 **Long-term memory**: flaky-test history, risk scores per feature, and a QA brain that learns your product.

## Built with

| | |
|---|---|
| **[Omega](https://github.com/future-agi/omega)** | Agents, workflows, checkpoints, crash recovery, the nightly schedule |
| **Tirion** | Writes Alfred's regression tests every night |
| **SonarQube Cloud** | Quality gate on every PR |
| Playwright · Jira Cloud · GitHub · Railway | Browser, tickets, PRs, environments |
| Claude Code | Used to write much of Alfred's source code and the FlexFit demo features |

Made for the [WeMakeDevs Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift).
The full product vision lives in [docs/VISION.md](docs/VISION.md).
