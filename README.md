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
  <img alt="Jira, Azure DevOps, GitHub, Linear" src="https://img.shields.io/badge/works_in-Jira_·_Azure_DevOps_·_GitHub_·_Linear-C9A75E?style=flat-square&labelColor=0B0D10">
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
> diff that caused it, files it in your tracker and sends the ticket back to the developer.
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
| 🎫 **Owns the QA queue** | Picks up every *Ready for QA* ticket in your tracker (Jira, Azure Boards, GitHub Issues, Linear) on its own, maps it to its PR, and stays on duty all night, so an urgent fix moved to QA at 2 AM is tested by 2:10 |
| 🧭 **Understands the change** | Reads the ticket, the acceptance criteria and the diff against a living product map (features → flows → business rules → tests) to know what could break, not just what changed |
| 🌐 **Tests like a user** | Drives a real browser through real flows on staging and on QA (or the PR's own preview) side by side, with screenshots, traces, console and network errors for every step |
| 🔬 **Thinks like an investigator** | Reruns every failure, separates real regressions from flaky tests and from bugs that were already on main, and even recognises when a *different* PR deployed on QA is the real culprit |
| 🛡️ **Enforces code quality** | Reads SonarQube's quality gate on every PR; a failing gate sends the ticket back, even when every browser test passed |
| 🧾 **Files bugs developers love** | Observable titles, numbered repro steps, expected vs actual, screenshot, likely cause with confidence, linked to the exact lines of the PR diff; never a duplicate |
| 🔁 **Moves the work forward** | Passed → **Done**. Broken → back to **In Progress**. Unclear → left for a human, with the reason |
| 🧬 **Grows its own test suite** | Tirion writes a new regression test for every confirmed bug and every untested acceptance criterion; Alfred validates each one on QA *and* staging before keeping it |
| 💥 **Survives anything** | Every step is checkpointed in Omega. Kill it, reboot, pull the power: it resumes from the last finished step, automatically |
| ☕ **Briefs the team** | A morning report (in your tracker, Slack or Teams, and as a polished HTML briefing) with what needs attention first, side-by-side screenshots, and an honest section on what went wrong with Alfred itself |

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
  A[🌙 Omega schedule<br/>tonight is due] --> B[🎫 Tracker<br/>Ready for QA]
  B --> C[🔗 GitHub<br/>find the PR]
  C --> D[🚀 Test env<br/>is the change deployed?]
  D --> E[🧠 Omega workflow<br/>per ticket]
  E --> F[🧬 Tirion<br/>new regression tests]
  F --> G{🕯 On duty<br/>new tickets?}
  G -- every 10 min --> B
  G -- morning --> H[☕ Briefing<br/>tracker · chat · HTML]
```

Inside each ticket, one **Omega workflow**, checkpointed after every step:

```mermaid
flowchart LR
  I[Intake] --> CA[Change Analyst 🤖] --> P[QA Planner 🤖] --> X[Execute<br/>staging vs QA] --> S[SonarQube gate] --> V[Investigator 🤖] --> J[Ticket report]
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
- **Never repeats itself.** Omega checkpoints every step; tracker writes are deduplicated; a lock keeps one night at a time.
- **Always shows its work.** A timestamped log of every step, and a report section on its own failures.

## Use Alfred on your repo

Alfred plugs into any web app's repo. Everything it needs lives in one `.alfred/` folder next to your code:

```bash
npx alfred init        # detects your code host and stack, asks for your tracker and test environments
                       # → .alfred/alfred.yaml; put tokens in .alfred/.env (from .env.example)
npx alfred doctor      # checks every connection: tracker, code host, envs, test logins, SonarQube, model
npx alfred map         # generates .alfred/product-map.yaml from your code and your running app
npx alfred onboard     # writes the first test scenarios (Tirion or an agent) and keeps the ones that pass
npx alfred schedule install   # on duty every night; or test one ticket now: npx alfred test PROJ-123
```

The same steps are packaged as skills for coding agents in [`skills/`](skills/): `alfred-setup`,
`alfred-generate-product-map` and `alfred-onboard`.

```
.alfred/
  alfred.yaml        what to test, where, and which tools to use
  product-map.yaml   features → flows → routes → business rules → scenarios (generated, reviewed by you)
  scenarios/         the regression library Alfred and Tirion grow
  actions.ts         optional: steps only your product needs (bookClass, applyCoupon…)
  runs/  .env        nightly evidence and secrets (gitignored)
```

### Works with

| | |
|---|---|
| **Trackers** | Jira Cloud · Azure DevOps Boards · GitHub Issues · Linear |
| **Code hosts** | GitHub · Azure Repos |
| **Test environments** | Any staging + QA URLs (Railway, Render, a VM…) · per-PR previews on Vercel, Netlify, Cloudflare Pages · local builds of each PR |
| **Quality gate** | SonarQube Cloud and SonarQube Server |
| **Reports** | Your tracker · Slack · Microsoft Teams · HTML briefing |

Each is an adapter behind a small interface ([`src/ports.ts`](src/ports.ts)), so adding GitLab or Bitbucket is one file.

### Commands

| Command | Does |
|---|---|
| `alfred init` / `doctor` | Set up, then check every connection (read-only) |
| `alfred map [--force]` | Generate the product map (repo scan + app crawl + AI mapper, checkpointed in Omega) |
| `alfred onboard [--max N]` | Write and validate the first scenarios |
| `alfred qa [ids] [--url URL]` | Run scenarios against an env |
| `alfred test KEY` | Test one ticket end to end (files bugs, moves the ticket) |
| `alfred night --hours 6` | A night by hand (`--only`, `--no-suite`, `--suite-pr`, `--new`) |
| `alfred nightly [--now]` | One Omega schedule tick: runs tonight if due, resumes an interrupted night |
| `alfred report [night] [--send]` | Rebuild the briefing, optionally send it again |
| `alfred schedule install` | Nightly schedule as a systemd timer (Linux) |

The demo app from the hackathon, FlexFit Studio, keeps its own setup in
[its repo's `.alfred/`](https://github.com/Phoenix1531/flexfit-studio) — the reference example of a product-specific
`actions.ts`.

## Where Alfred goes next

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
| Playwright | The browser every test runs in |
| Claude Code | Used to write much of Alfred's source code and the FlexFit demo features |

Made for the [WeMakeDevs Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift).
The full product vision lives in [docs/VISION.md](docs/VISION.md).
