# Alfred — AI QA Workforce

**Your developers build. Alfred takes care of quality.**

Alfred is an autonomous QA workforce for modern software engineering teams. It continuously understands product changes, plans relevant tests, validates features against the running application, investigates defects, and maintains regression coverage as the product evolves.

The goal is to shorten the feedback loop between development and quality verification: **find bugs on the same day they are introduced, preserve implementation context, and free QA engineers from repetitive test maintenance so they can focus on deeper quality engineering.**

---

## The problem

AI-assisted development has made it much faster for small engineering teams to write features, fix bugs, improve existing functionality, and submit pull requests. Quality verification has not accelerated at the same rate.

This creates a growing gap between how quickly software changes and how quickly those changes are tested:

- **Context loss:** QA often discovers defects after the developer has moved to other work. The developer must reconstruct what changed and why before fixing it.
- **QA bottlenecks:** Human QA engineers receive a growing queue of features, fixes, and pull requests to validate.
- **Regression maintenance:** Existing automated tests need constant updates as pages, selectors, workflows, and business rules change.
- **Late feedback:** Defects can remain undetected for hours or days and may reach users before they are discovered.
- **Underused QA expertise:** QA engineers spend too much time maintaining and repeatedly executing tests instead of exploring risk and finding new defects.

Alfred addresses this by operating alongside the development workflow instead of treating QA as a final downstream stage.

## Product vision

Alfred is not just an AI test-case generator or a browser automation script. It is a coordinated QA workforce that:

1. Understands the product's features, pages, user roles, workflows, business rules, technical components, and dependencies.
2. Reads development work from issue trackers and source control.
3. Determines which parts of the product and which existing tests are affected by a change.
4. Plans acceptance, regression, and risk-driven exploratory scenarios.
5. Executes tests against the actual running application using Playwright.
6. Investigates failures, reproduces likely defects, and captures actionable evidence.
7. Creates developer-ready bug reports linked to the original work.
8. Maintains the product knowledge and regression suite as verified changes are delivered.

Alfred augments human QA engineers; it does not replace human judgement for ambiguous requirements, complex exploratory testing, or high-impact decisions.

## Core principles

- **Change-aware, not indiscriminate:** Select tests based on the change and its dependencies rather than running everything for every pull request.
- **Product-aware:** Reuse a versioned product knowledge graph instead of rediscovering the application for every task.
- **Evidence-first:** A failed browser action is a defect candidate, not automatically a confirmed bug.
- **Deterministic execution:** AI plans tests; a controlled Playwright runner executes reusable actions and explicit assertions.
- **Continuously maintained:** Verified defects become regression scenarios, while outdated tests and knowledge are reviewed and revised.
- **Safe by default:** Test isolated environments, tie results to exact commits, protect credentials, and require human approval for application-code fixes and uncertain decisions.

---

## High-level architecture

```mermaid
flowchart TD
    A[GitHub: PRs, commits, diffs, CI] --> I[Integration and event intake]
    B[Jira: stories, bugs, acceptance criteria] --> I
    I --> O[Omega workflow orchestrator]
    O --> C[Change Analyst]
    C <--> K[Product Knowledge Graph]
    C --> P[QA Planner]
    P <--> Q[QA Memory and Scenario Library]
    P --> E[Playwright Execution Engine]
    E --> D[Defect Investigator]
    D --> R[QA Report and Evidence]
    D --> U[Knowledge and Test Curator]
    U --> K
    U --> Q
    U --> T[Tirion coding worker]
    T --> S[Tests, helper changes, proposed code changes]
    S --> SQ[SonarQube quality gate]
    R --> GH[GitHub / Jira bug and status updates]
    O --> W[Persistent workflow checkpoints]
```

### 1. Integration and event intake

**GitHub** is the implementation and source-control input:

- Pull requests, descriptions, branches, commits, and changed files.
- Diffs and linked issues.
- CI status and deployment references.
- Existing bugs, comments, and review context.

**Jira** is the requirements and work-management input:

- User stories and feature requests.
- Acceptance criteria and descriptions.
- Bug reports, priority, and severity.
- Related tickets, comments, and status changes.

GitHub and Jira data are normalized into a shared `WorkItem` model. Webhooks should trigger prompt processing, with polling as a fallback. Event IDs, PR numbers, and commit SHAs are used for deduplication.

A PR must be associated with a specific deployed commit before Alfred reports that the PR was tested. If acceptance criteria are missing or ambiguous, Alfred should flag the gap instead of inventing product requirements.

### 2. Product Intelligence Engine — living product memory

The Product Knowledge Graph (PKG) is Alfred's long-term understanding of the application. It is a structured, versioned knowledge store, not a large prompt or a collection of unverified AI summaries.

It models these node types:

| Node | Example |
|---|---|
| Feature | Class Booking |
| Page / Route | Class Schedule |
| User Role | Member, Trainer, Admin |
| User Journey | Member books a class |
| Business Rule | Confirmed bookings cannot exceed class capacity |
| Technical Component | Booking tRPC procedure |
| Data Entity | Booking, Membership, Class |
| Test Scenario | Prevent booking a cancelled class |

Relationships connect features to pages, rules, components, roles, journeys, data entities, and tests. These relationships let Alfred trace a code change to affected product behaviour and relevant regression scenarios.

#### Initial product discovery

When a project is connected, Alfred bootstraps its knowledge from:

1. Repository structure, README, routes, components, server procedures, schemas, database models, enums, validation logic, and existing tests.
2. Browser discovery of accessible pages, navigation, forms, actions, and visible states.
3. Authentication code and configured test accounts to identify roles and access rules.
4. Issue descriptions and approved acceptance criteria to establish intended behaviour.
5. Executed tests and verified observations to add evidence and confidence.

Every knowledge record stores provenance: source type, file path or ticket, commit SHA or deployment, confidence, verification status, and last verification time.

Code analysis can establish implementation facts, but it cannot by itself establish that the implementation matches product intent. Observed behaviour must never automatically become the expected behaviour.

#### Knowledge lifecycle

- **Discovered:** Extracted from code, documentation, tickets, or browser exploration.
- **Inferred:** A likely relationship or rule derived from evidence but not confirmed.
- **Pending review:** Conflicting or ambiguous information requiring confirmation.
- **Verified:** Supported by an authoritative requirement or approved rule and appropriate validation.
- **Superseded:** Replaced by a newer, traceable revision.

Implementation changes (such as a procedure moving files) can be proposed automatically from repository evidence. Product behaviour changes (such as a new permission or membership rule) need an approved requirement or human confirmation.

#### Versioned memory

Product knowledge is tied to repository commits and deployments. A QA job retrieves the knowledge revision appropriate to the code under test, rather than blindly using the latest map. This prevents newer rules from contaminating tests against older commits.

### 3. QA planning and change impact analysis

The Change Analyst correlates:

- Ticket description and acceptance criteria.
- PR description, commits, and diff.
- Relevant product knowledge.
- Existing regression scenarios.
- Historical verified defects and flaky-test information.

It produces a structured `ChangeContext` containing the change type, affected features, routes, roles, business rules, components, data entities, dependencies, uncertainty, and candidate tests.

Alfred distinguishes five change types:

| Change type | QA focus |
|---|---|
| New feature | Acceptance criteria and new workflows |
| Bug fix | Reproduce the original bug and verify the resolution |
| Enhancement | Validate changed behaviour and dependent workflows |
| Deletion | Check removal, references, and dependent workflows |
| Refactoring | Verify that existing behaviour remains unchanged |

The QA Planner creates three scenario groups:

- **Acceptance:** Directly verifies ticket requirements.
- **Impacted regression:** Reuses existing scenarios linked to affected features and dependencies.
- **Exploratory edge cases:** Proposes additional risk-driven cases based on business rules, permissions, data states, concurrency, and historical defects.

The first version uses an explainable risk score based on business criticality, change complexity, dependency impact, historical defect frequency, and permission/data sensitivity. It should not rely on an opaque ML risk model.

### 4. QA Execution Engine — Playwright

AI should plan the tests, but it should not generate and execute arbitrary browser scripts for every scenario. Alfred uses a structured scenario format and a reusable action library.

Example actions:

- Authentication: log in as a configured role, log out.
- Navigation: open a known route or feature area.
- Operations: search, book a class, cancel a booking, create a membership, check attendance.
- Assertions: verify visibility, status, permission, balance, API response, and resulting application state.

The scenario definition references approved actions and explicit expected outcomes. A validator checks that the scenario is executable before the Playwright runner starts.

Browser execution supports:

- Isolated browser contexts for separate roles.
- Controlled test data and cleanup.
- Screenshots, video where useful, and Playwright traces.
- Console and network error collection.
- Timeouts, bounded retries, and reproducible run metadata.
- Verification that the target deployment is running the intended commit.

Each scenario returns one of four states:

| State | Meaning |
|---|---|
| PASS | Expected behaviour was verified. |
| FAIL | A reproducible application defect is supported by evidence. |
| BLOCKED | Environment, data, or infrastructure prevented execution. |
| NEEDS REVIEW | Requirements or evidence are insufficient for a reliable conclusion. |

#### Baseline comparison

For changes to existing behaviour, Alfred should run relevant scenarios against both the base version and the PR preview when compatible deployments are available. If the base passes and the PR version fails, the change is a strong regression candidate. If both fail, Alfred investigates a pre-existing defect. New functionality is evaluated against its acceptance criteria because it may not exist in the base version.

### 5. QA Memory and regression suite

The QA suite is separate from the product map and contains three collections:

| Collection | Purpose |
|---|---|
| Sanity | Small set of critical workflows that should always work |
| Regression | Persistent scenarios protecting verified behaviour and past defects |
| Change-specific | Temporary scenarios generated for the current PR or ticket |

Scenario lifecycle:

1. **Proposed:** Generated from requirements and change analysis.
2. **Executable:** Validated against the supported action library and selectors.
3. **Verified:** Executed with controlled data and an established expected outcome.
4. **Regression:** Promoted to the persistent regression suite.

Scenarios can also be marked obsolete, blocked, flaky, or requiring review. A failing test must not be weakened or deleted simply to make the suite green. If a requirement changes, the old scenario is superseded with a reason and a replacement is added.

A Test Curator detects stale selectors, duplicates, outdated expectations, repeated intermittent failures, and gaps in scenario coverage. It proposes changes; Tirion can implement approved test and helper changes in an isolated Git worktree.

### 6. Defect investigation and reporting

A Playwright failure is only a defect candidate. The Defect Investigator:

1. Inspects the failed assertion, trace, screenshot, console, and network evidence.
2. Re-runs the scenario with clean browser state and controlled test data.
3. Checks whether the expected behaviour is supported by an authoritative requirement or verified product rule.
4. Compares base and PR behaviour where relevant.
5. Classifies the result.
6. Checks for duplicate open defects before creating a new one.

Failure categories:

- Product defect.
- Regression.
- Test defect.
- Environment or infrastructure failure.
- Ambiguous requirement.

A verified bug report includes the title, severity, feature, environment, tested commit, linked ticket and PR, preconditions, numbered reproduction steps, expected and actual results, reproducibility, screenshots, traces, and relevant network/console evidence.

High-impact or ambiguous defects should require human approval before external publication. Existing duplicate bugs should be updated with new evidence rather than duplicated.

### 7. Knowledge and test curation

After a QA job, Alfred proposes two distinct updates:

- **Product knowledge revision:** Updates verified implementation relationships, affected components, routes, and dependencies. Behavioural rules require authoritative requirements or human confirmation.
- **QA suite revision:** Adds or updates scenarios only when their expected behaviour and execution have been validated.

The application must not learn a bug as expected behaviour simply because the browser observed it. Knowledge revisions are versioned and auditable.

---

## Agent workforce

Omega coordinates specialised agents. Agents exchange structured outputs rather than long conversational handoffs.

| Agent | Responsibility | Main inputs / tools | Output |
|---|---|---|---|
| Change Analyst | Understand tickets, PRs, diffs, and product impact | GitHub MCP, Jira MCP, Knowledge API | ChangeContext |
| QA Planner | Select regression tests and propose acceptance/edge scenarios | Knowledge API, Scenario Library | TestPlan |
| Browser QA | Execute approved scenarios against the running app | Playwright, test data, evidence collector | TestResults and Evidence |
| Defect & Knowledge Investigator | Reproduce failures, classify defects, prepare reports, curate knowledge and tests | Playwright evidence, GitHub/Jira MCP, Knowledge API | Defects and proposed revisions |

A Test Curator responsibility can initially live inside the Defect & Knowledge Investigator. The number of agents is not the goal; clearly separated responsibilities and reliable handoffs are.

## Mandatory tool integration

### Omega — orchestration and durable execution

Omega is the factory's operating system. It:

- Receives and deduplicates QA jobs.
- Assigns tasks and manages dependencies.
- Runs independent analysis and testing tasks in parallel where safe.
- Controls concurrency for shared environments.
- Maintains retries, timeouts, execution traces, and logs.
- Persists checkpoints after meaningful stages and resumes interrupted jobs.
- Schedules recurring sanity and regression runs.

Each workflow stage persists its structured output. External side effects such as issue creation, test promotion, and knowledge updates use idempotency keys to prevent duplicates after restarts.

### Tirion — primary coding worker

Tirion is used to build Alfred and to perform delegated coding tasks, including:

- Adding or updating regression tests.
- Repairing test helpers and supported action libraries.
- Updating test infrastructure when the application changes.
- Preparing proposed fixes when explicitly allowed.

Tirion works in an isolated worktree or branch, receives a bounded task and relevant context, runs the required checks, and returns changed files and results. Application business-logic fixes remain human-approved by default.

### SonarQube — code quality gate

SonarQube validates Alfred's own code and code changes produced by Tirion. Unit tests, type checks, and relevant Playwright tests run before analysis. A passing quality gate is required before a code-change PR is considered ready for human review.

SonarQube does not validate application behaviour; Playwright provides functional evidence. Both checks are required for proposed code changes.

---

## Persistence and memory model

Alfred maintains three separate stores:

| Store | Contents | Lifecycle |
|---|---|---|
| Product Memory | Features, routes, roles, permissions, business rules, journeys, components, entities, provenance, revisions | Long-term, versioned |
| QA Memory | Scenarios, versions, executions, evidence references, defects, flaky history, coverage relationships | Long-term, versioned |
| Workflow Memory | Current job, stage, agent outputs, completed tasks, pending work, recovery metadata | Managed by Omega |

For the initial implementation, use SQLite with a relational schema and explicit relationship tables. Provide a Knowledge Retrieval API so agents receive only the subgraph relevant to a ticket and commit. A vector database is not required for the first version; indexed relational retrieval is more inspectable and sufficient for a bounded project.

---

## FlexFit Studio — initial demonstration target

FlexFit Studio is the initial target application used to demonstrate Alfred. The target repository is:

- Repository: `Phoenix1531/flexfit-studio`
- Stack described by the project: Next.js, React, TypeScript, tRPC, Drizzle ORM, SQLite, and Vitest.
- Roles documented in the application include member, trainer, and admin. Any additional staff workflow must be verified against the actual authorization implementation.

The first product map should cover these domains, then verify exact routes, procedures, permissions, and business rules from source code and the running application:

| Domain | Initial QA focus |
|---|---|
| Class Scheduling | Class visibility, schedule, status, capacity |
| Class Booking | Eligibility, credits, duplicate booking, capacity |
| Membership Management | Expiry, balances, validity, status |
| Waitlist | Queue state, cancellation, promotion rules |
| Attendance | Status transitions and booking consistency |
| Check-in Kiosk | Member lookup, eligibility, duplicate check-in |
| Admin Dashboard | Data aggregation and role-based access |
| Corporate Membership | Credit allocation and usage |

### Initial user journeys

1. **Member books a class:** Log in, browse classes, select a class, validate membership and availability, book, and verify booking/credit state.
2. **Member cancels a class:** Open bookings, select an eligible booking, confirm cancellation, verify status, credit restoration, and applicable waitlist behaviour.
3. **Full class and waitlist:** Select a full class, join the waitlist, cancel a confirmed booking, and verify the configured waitlist policy.
4. **Studio check-in:** Search for a member, select a class, record check-in, and verify attendance state.

These are starting hypotheses for product discovery, not a substitute for source verification. Exact cancellation windows, credit restoration rules, waitlist policies, and permissions must be established from code and approved requirements.

### Initial sanity suite

- Member login.
- Class schedule loads.
- Membership details load.
- Valid class booking.
- Admin dashboard loads.

### Initial regression scenarios

- Cannot book a cancelled class.
- Cannot book without eligible membership/credits.
- Duplicate booking is prevented.
- Full class follows the configured waitlist rules.
- Eligible cancellation restores credits correctly.
- Attendance state remains consistent with booking lifecycle.

### Primary demonstration scenario

**Requirement:** Members can cancel their own eligible class bookings.

**Intentional regression:** A PR accidentally stops restoring membership credits after successful cancellation.

Alfred should:

1. Ingest the ticket and PR.
2. Retrieve class booking and membership knowledge.
3. Identify cancellation, credit restoration, and waitlist dependencies.
4. Select acceptance and regression scenarios.
5. Test the PR preview as a member using Playwright.
6. Reproduce the missing credit restoration and capture evidence.
7. Create a linked defect report with clear reproduction steps.
8. Ask Tirion to add a regression test in an isolated worktree.
9. Run unit/type/Playwright checks and SonarQube analysis on Alfred's code changes.
10. Update the QA suite and propose a versioned product knowledge revision.

The demo should show a complete workflow, not a dashboard populated with simulated results.

---

## Initial technology choices

| Layer | Technology | Purpose |
|---|---|---|
| Dashboard | Next.js + TypeScript | Project setup, jobs, reports, knowledge and QA views |
| Agent orchestration | Omega | Agents, workflows, scheduling, checkpoints |
| Coding worker | Tirion CLI | Build Alfred and maintain tests/helpers |
| Code quality | SonarQube | Static analysis and quality gate |
| Browser automation | Playwright | Real application testing and evidence |
| Persistence | SQLite + Drizzle | Product memory, QA memory, job metadata |
| Integrations | GitHub MCP + Jira MCP | Requirements, PRs, bugs, comments, reporting |
| Evidence | Local/object artifact storage | Screenshots, traces, videos, logs, reports |

### Suggested repository layout

```text
alfred/
├── apps/
│   └── dashboard/
├── src/
│   ├── agents/
│   ├── workflows/
│   ├── integrations/
│   │   ├── github/
│   │   └── jira/
│   ├── knowledge/
│   ├── qa/
│   │   ├── planner/
│   │   ├── executor/
│   │   ├── actions/
│   │   ├── failure-classifier/
│   │   ├── evidence/
│   │   └── reporters/
│   ├── database/
│   └── core/
├── qa/
│   └── targets/
│       └── flexfit/
│           ├── project.yaml
│           ├── product-profile.yaml
│           ├── actions/
│           └── scenarios/
│               ├── sanity/
│               └── regression/
├── tests/
│   ├── unit/
│   └── integration/
├── artifacts/
├── runs/
├── .env.example
├── sonar-project.properties
└── README.md
```

---

## Safety, trust, and operational requirements

- Only test explicitly configured staging or preview environments; block production URLs by default.
- Verify the deployed commit SHA before reporting test results for a PR.
- Use synthetic test accounts and isolated browser contexts/data.
- Keep credentials out of prompts, logs, screenshots, traces, and reports.
- Use bounded concurrency and avoid running destructive tests against shared environments.
- Make external side effects idempotent, including bug creation and knowledge/test updates.
- Do not automatically convert observed application behaviour into expected product behaviour.
- Do not silently weaken, delete, or rewrite failing regression assertions.
- Escalate ambiguous requirements and high-impact defects for human review.
- Do not automatically merge PRs or modify application business logic by default.
- Preserve an audit trail linking tickets, commits, deployments, knowledge revisions, scenarios, executions, evidence, and reported defects.

## Implementation plan

### Phase 1 — Working vertical slice

- Connect a single GitHub repository and one issue source.
- Bootstrap a minimal FlexFit product map.
- Store product and QA knowledge in SQLite.
- Receive one PR/ticket and construct a ChangeContext.
- Select a few known scenarios.
- Execute them against a commit-specific preview using Playwright.
- Produce a report with evidence.

### Phase 2 — Autonomous QA workflow

- Add specialised Omega agents and durable checkpoints.
- Add defect reproduction and duplicate detection.
- Publish verified defects to GitHub/Jira.
- Add baseline-versus-PR regression comparison.
- Add scenario lifecycle and regression promotion.

### Phase 3 — Coding and quality feedback loop

- Delegate regression test/helper work to Tirion.
- Run unit, type, and Playwright checks.
- Validate code changes using SonarQube.
- Open human-reviewable PRs.
- Add versioned knowledge revisions and recovery/idempotency tests.

### Phase 4 — Continuous operation

- Add webhooks plus polling fallback.
- Run scheduled sanity and broader regression jobs.
- Add queue limits and environment-aware concurrency.
- Demonstrate an unattended run, interruption, and checkpoint-based recovery.

---

## Success criteria

Alfred is useful when it can demonstrate that it:

- Understands the intent and implementation of a real change using traceable sources.
- Selects relevant existing tests rather than repeatedly testing everything.
- Executes functional checks against the actual application.
- Distinguishes product defects from test and environment failures.
- Produces reproducible, evidence-backed bug reports.
- Preserves product and QA knowledge across jobs and process restarts.
- Converts verified defects into durable regression protection.
- Uses Omega for real orchestration and recovery, Tirion for real coding work, and SonarQube as a real code quality gate.

**Guiding principle:** Developers should be able to move as fast as AI allows. Quality verification should move at the same pace.

---

## Project status

Hackathon build (Dec 2026). What runs today against real services, and what is still roadmap:

| Piece | Status |
|---|---|
| Nightly QA run (`pnpm alfred:night`) | ✅ Real: Jira "Ready for QA" tickets → linked GitHub PR → one Omega workflow per ticket |
| Omega orchestration | ✅ Workflows `alfred-qa-job` and `alfred-suite-curator`, checkpointed in `.omega/workflow-runs.json` |
| Change Analyst, QA Planner, Investigator agents | ✅ Omega agent steps with JSON output; planner can only pick known scenarios |
| Playwright on base vs PR | ✅ Preview per ref (git worktree + own SQLite + `next dev`); screenshots, trace, console and network errors |
| Verdicts | ✅ regression / pre-existing / flaky (failure rerun once) / blocked / needs review |
| Jira | ✅ Bugs with repro steps + screenshot, linked and deduped; ticket → Done or In Progress. Uses REST: Atlassian's MCP server refuses Jira calls for this site |
| Tirion | ✅ Writes new regression scenarios for uncovered acceptance criteria; Alfred only keeps ones that pass. Slow (~20 min) and not always successful |
| F1 race report | ✅ `runs/night-*/report-f1.html` and `report-alfred.html` (`pnpm alfred:report` to rebuild) |
| Product knowledge | 🟡 Hand-written graph in `qa/targets/flexfit/product-profile.yaml`, no automatic discovery |
| Scheduling | 🟡 `pnpm alfred:schedule [23:00]` (local loop); Omega cron needs an Omega Studio project |
| SonarQube, dashboard app, webhooks, versioned memory, parallel tickets | ❌ Roadmap |

Run the demo: `pnpm seed:demo --reset` (tickets back to Ready for QA, old Alfred bugs closed) then `pnpm alfred:night`.
Plans and day-by-day log: [ALFRED_REIMAGINED.md](ALFRED_REIMAGINED.md).
