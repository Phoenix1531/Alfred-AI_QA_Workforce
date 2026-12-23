// Alfred's QA job for one ticket as an Omega workflow:
// intake → Change Analyst → plan context → QA Planner → execute (base vs head, rerun failures)
// → quality gate (SonarQube) → Investigator → ticket report (bugs filed, ticket moved) in the team's tracker.
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  agentStep,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  workflowEdge,
} from "@future-agi/omega-core";
import { changeAnalyst, investigator, model, parseJsonAnswer, qaPlanner } from "./agents/index.js";
import { platform } from "./adapters/index.js";
import type { Project } from "./config.js";
import type { Change, Gate } from "./ports.js";
import { stepText } from "./qa/actions.js";
import { runDurable } from "./durable.js";
import { runScenario, type Scenario, type ScenarioResult } from "./qa/runner.js";

export type Job = {
  runDir: string;
  project: Project;
  scenarios: Scenario[];
  base: string; // git refs compared
  head: string;
  ticketText: string; // summary, description, acceptance criteria
  ticket?: { key: string; url: string }; // set for tracker-driven jobs: enables bug filing and moving the ticket
  change?: Change;
};

const MAX_DIFF_CHARS = 20_000;

const save = (job: Job, file: string, data: unknown) =>
  writeFileSync(join(job.runDir, file), JSON.stringify(data, null, 2));

const anyObject = { type: "object", additionalProperties: true };

export type Verdict = "ok" | "regression" | "pre-existing" | "flaky" | "blocked" | "needs-review";

export function verdict(base: ScenarioResult["status"] | undefined, head: ScenarioResult["status"]): Verdict {
  if (head === "PASS") return "ok";
  if (head === "FAIL" && base === "PASS") return "regression";
  if (head === "FAIL" && base === "FAIL") return "pre-existing";
  if (head === "BLOCKED") return "blocked";
  return "needs-review";
}

function sonarText(g: Gate) {
  const head = { OK: "✅ SonarQube quality gate passed", ERROR: "❌ SonarQube quality gate FAILED", PENDING: "⏳ SonarQube has not analysed the latest PR commit yet", NONE: "➖ No SonarQube analysis for this PR" }[g.status];
  return [
    `${head}: ${g.url}`,
    ...g.failedConditions.map((c) => `• ${c.metric}: ${c.actual} (limit ${c.threshold})`),
    ...g.issues.map((i) => `• [${i.severity} ${i.type}] ${i.message} — ${i.where}`),
  ].join("\n");
}

export function buildWorkflow(job: Job) {
  const index = job.scenarios.map(({ id, title, collection, feature, rules }) => ({ id, title, collection, feature, rules: rules ?? [] }));
  const git = (cmd: string) => execSync(`git ${cmd}`, { cwd: job.project.repo, encoding: "utf8" }).trim();
  // The other PRs deployed on QA besides this one (QA runs them all at once), with their diffs, so the Investigator
  // can tell a failure this PR caused from one another change caused.
  const { envs } = job.project.config;
  const otherChanges = (staging: string, qa: string) => {
    if (envs.mode !== "shared" || envs.provider === "local") return [];
    try {
      const own = job.head.replace(/^origin\//, "");
      const branches = git(`log --merges --format=%s ${staging}..${qa}`)
        .split("\n")
        .map((l) => l.match(/^Merge (?:branch |remote-tracking branch )?'?(?:origin\/)?([^'\s]+)'? into /)?.[1])
        .filter((b): b is string => !!b && b !== own);
      let budget = 6_000;
      return [...new Set(branches)].map((b) => {
        const diff = git(`diff ${staging}...origin/${b} -- . ':!pnpm-lock.yaml'`).slice(0, Math.max(budget, 300));
        budget -= diff.length;
        return { branch: b, files: git(`diff --name-only ${staging}...origin/${b}`).split("\n"), diff };
      });
    } catch {
      return []; // commits not fetched locally: the Investigator still has this PR's own diff
    }
  };

  const intake = tool({
    name: "intake",
    description: "Collects the ticket, PR diff, product map and scenario index for a QA job.",
    inputSchema: anyObject,
    execute: () => {
      const diff = git(`diff ${job.base}...${job.head}`);
      const work = {
        base: { ref: job.base, sha: git(`rev-parse ${job.base}`) },
        head: { ref: job.head, sha: git(`rev-parse ${job.head}`) },
        commits: git(`log --format=%s ${job.base}..${job.head}`).split("\n").filter(Boolean),
        ticket: job.ticketText,
        change: job.change ?? null,
        diff: diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n…(diff truncated)` : diff,
        productMap: existsSync(join(job.project.dir, "product-map.yaml")) ? readFileSync(join(job.project.dir, "product-map.yaml"), "utf8") : "(no product map yet: run `alfred map`)",
        scenarioIndex: index,
      };
      save(job, "intake.json", work);
      return work;
    },
  });

  const planContext = tool({
    name: "plan_context",
    description: "Validates the ChangeContext and hands it to the planner with the scenario index.",
    inputSchema: anyObject,
    execute: (answer: any) => {
      const changeContext = parseJsonAnswer(answer.content);
      if (!Array.isArray(changeContext.affectedFeatures)) throw new Error("ChangeContext has no affectedFeatures");
      save(job, "change-context.json", changeContext);
      return { changeContext, scenarioIndex: index };
    },
  });

  const execute = tool({
    name: "execute_plan",
    description: "Runs the selected scenarios with Playwright against the base and head environments and compares them.",
    inputSchema: anyObject,
    execute: async (answer: any) => {
      const plan = parseJsonAnswer(answer.content);
      const known = new Set(index.map((s) => s.id));
      plan.selected = (plan.selected ?? []).filter((s: any) => known.has(s.id));
      if (!plan.selected.length) {
        // Planner picked nothing usable: fall back to every scenario of the affected features.
        const features: string[] = JSON.parse(readFileSync(join(job.runDir, "change-context.json"), "utf8")).affectedFeatures;
        plan.selected = index
          .filter((s) => features.includes(s.feature))
          .map((s) => ({ id: s.id, group: "regression", reason: "fallback: linked to an affected feature" }));
      }
      save(job, "plan.json", plan);
      const selected = job.scenarios.filter((s) => plan.selected.some((p: any) => p.id === s.id));

      const results: Record<"base" | "head", ScenarioResult[]> = { base: [], head: [] };
      const shas: Record<string, string> = {};
      const urls: Record<string, string> = {};
      for (const side of ["base", "head"] as const) {
        // base = the product as it is; head = with the change (a shared QA env, a PR preview or a local build).
        // On a shared QA env the Investigator weighs the PR diff to judge whether a failure is this ticket's.
        const env = await platform(job.project).envs.open(side, { change: job.change, ref: job[side] });
        const project = { ...job.project, baseUrl: env.url, repo: env.repo };
        shas[side] = env.sha;
        urls[side] = env.url;
        try {
          for (const s of selected) {
            let r = await runScenario(project, s, join(job.runDir, side));
            // Investigator's first move: a PR failure must reproduce on a clean rerun before it can become a bug.
            if (side === "head" && r.status === "FAIL") {
              const rerun = await runScenario(project, s, join(job.runDir, "head-rerun"));
              r = { ...r, reproduced: rerun.status === "FAIL" } as any;
            }
            results[side].push(r);
          }
        } finally {
          env.stop();
        }
      }

      const comparison = selected.map((s, i) => {
        const base = results.base[i];
        const head = results.head[i];
        return {
          id: s.id,
          title: s.title,
          base: base.status,
          head: head.status,
          verdict: (head as any).reproduced === false ? "flaky" : verdict(base.status, head.status),
          failure: head.failure,
          screenshot: head.failure && head.steps[head.failure.step - 1]?.screenshot,
          steps: s.steps.map((st) => stepText(job.project.actions, st)),
        };
      });
      save(job, "results.json", { shas, urls, comparison, results });
      // What the Investigator needs: the ticket, the change, and only the scenarios that did not pass.
      const changeContext = JSON.parse(readFileSync(join(job.runDir, "change-context.json"), "utf8"));
      return JSON.parse(
        JSON.stringify({
          ticket: job.ticketText,
          change: changeContext.summary,
          diff: JSON.parse(readFileSync(join(job.runDir, "intake.json"), "utf8")).diff.slice(0, 8_000), // evidence for the likely cause
          otherChangesOnQa: comparison.some((c) => c.verdict !== "ok") ? otherChanges(shas.base, shas.head) : [],
          notPassing: comparison.filter((c) => c.verdict !== "ok"),
        }),
      ); // drop undefined fields: tool output must be JSON
    },
  });

  const sonarGate = tool({
    name: "sonar_gate",
    description: "Reads the PR's quality gate (SonarQube) and new issues, and adds them to what the Investigator sees.",
    inputSchema: anyObject,
    execute: async (prev: any) => {
      // The gate analyses the PR's own commit, not a shared QA deploy (which merges every ticket of the night).
      const quality = platform(job.project).quality;
      const sonar = quality && job.change ? await quality.gate(job.change) : null;
      save(job, "sonar.json", sonar);
      return JSON.parse(JSON.stringify({ ...prev, sonar }));
    },
  });

  const ticketReport = tool({
    name: "ticket_report",
    description: "Files confirmed bugs in the tracker, comments the results on the ticket and moves it on (passed) or back (failed).",
    inputSchema: anyObject,
    execute: async (answer: any) => {
      const { tracker } = platform(job.project);
      const words = { base: job.project.config.app.baseBranch ?? "main", pr: job.change ? `PR #${job.change.number}` : "the change" };
      const { shas, comparison } = JSON.parse(readFileSync(join(job.runDir, "results.json"), "utf8"));
      const sonar = JSON.parse(readFileSync(join(job.runDir, "sonar.json"), "utf8"));
      const investigation = parseJsonAnswer(answer.content);
      save(job, "investigation.json", investigation);
      const finding = (id: string) => investigation.findings?.find((f: any) => f.id === id);
      const isDefect = (c: any) => ["regression", "product-defect"].includes(finding(c.id)?.classification ?? "regression");
      const bugs: { key: string; url: string; created: boolean; scenario: string; verdict: string }[] = [];
      if (!job.ticket) return { outcome: "no-ticket", bugs, comparison, investigation, sonar };

      // One bug per root cause: a finding the Investigator marked as a duplicate of another is not filed again.
      const fileable = (c: any) => (c.verdict === "regression" || c.verdict === "pre-existing") && isDefect(c) && !finding(c.id)?.duplicateOf;
      for (const c of comparison.filter(fileable)) {
        const regression = c.verdict === "regression";
        const f = finding(c.id) ?? {};
        const bug = await tracker.createBug({
          summary: `${f.title ?? c.title} — ${regression ? `broken by ${words.pr}` : `fails on ${words.base} too`}`,
          relatesTo: job.ticket.key,
          // Regressions are per ticket; a pre-existing bug is filed once, whichever ticket finds it.
          dedupeKey: (regression ? `alfred-${job.ticket.key}-${c.id}` : `alfred-preexisting-${c.id}`).replace(/[^\w-]/g, ""),
          screenshot: c.screenshot,
          description: [
            `Found by Alfred while testing ${job.ticket.key}${job.change ? ` (${job.change.url})` : ""}.`,
            ...(f.impact ? [`Impact (${f.severity ?? "major"}): ${f.impact}`] : []),
            ...(f.suspectedCause ? [`Suspected cause: ${f.suspectedCause}`] : []),
            `Verdict: ${regression ? `REGRESSION: passes on ${words.base}, fails with the change` : `PRE-EXISTING: fails on ${words.base} and with the change`}.`,
            `Tested commits: ${words.base} ${shas.base.slice(0, 7)}, change ${shas.head.slice(0, 7)}. Scenario: ${c.id}.`,
            "",
            "Steps to reproduce:",
            ...c.steps.map((t: string, i: number) => `${i + 1}. ${t}`),
            "",
            `Fails at step ${c.failure.step}: ${c.failure.message} (reproduced on a clean rerun)`,
            `Expected: ${JSON.stringify(c.failure.expected)}`,
            `Actual: ${JSON.stringify(c.failure.actual)}`,
          ].join("\n"),
        });
        bugs.push({ ...bug, scenario: c.id, verdict: c.verdict, title: f.title ?? c.title, severity: f.severity ?? "major" } as any);
      }

      // A failing quality gate blocks the ticket even when every browser test passed (unless quality.blocking: false).
      const gateBlocks = sonar?.status === "ERROR" && job.project.config.quality?.blocking !== false;
      const failed = comparison.some((c: any) => c.verdict === "regression" && isDefect(c)) || gateBlocks;
      const unsure = comparison.some((c: any) => ["blocked", "needs-review", "flaky"].includes(c.verdict) || (c.verdict === "regression" && !isDefect(c)));
      const outcome = failed ? "failed" : unsure ? "needs-review" : "passed";
      const icon = { ok: "✅", regression: "❌", "pre-existing": "⚠️", flaky: "〰️", blocked: "⛔", "needs-review": "❓" } as Record<string, string>;
      await tracker.comment(job.ticket.key, [
        `Alfred nightly QA run: ${outcome.toUpperCase()}${job.change ? ` — ${job.change.url}` : ""}`,
        ...(investigation.summary ? [investigation.summary] : []),
        `${words.base} ${shas.base.slice(0, 7)} vs ${words.pr} ${shas.head.slice(0, 7)}`,
        ...comparison.map((c: any) => `${icon[c.verdict]} ${c.id}: ${c.verdict}${c.failure ? ` (${c.failure.message})` : ""}`),
        ...(bugs.length ? ["", "Bugs: " + bugs.map((b) => `${b.key} (${b.verdict})`).join(", ")] : []),
        ...(sonar ? ["", sonarText(sonar)] : []),
      ].join("\n"));
      if (outcome === "passed" || outcome === "failed") await tracker.setState(job.ticket.key, outcome);
      // needs-review: stays in the ready state for a human.

      const report = { ticket: job.ticket.key, outcome, bugs, investigation, sonar, comparison: comparison.map(({ steps, ...c }: any) => c) };
      save(job, "ticket-report.json", report);
      return report;
    },
  });

  return defineWorkflow({
    id: "alfred-qa-job",
    name: "Alfred QA job",
    steps: [
      inputStep("input"),
      toolStep("intake", intake),
      agentStep("change_analyst", changeAnalyst),
      toolStep("plan_context", planContext),
      agentStep("qa_planner", qaPlanner),
      toolStep("execute", execute, { config: { timeout: 900_000 } }),
      toolStep("sonar_gate", sonarGate),
      agentStep("investigator", investigator),
      toolStep("ticket_report", ticketReport),
      outputStep("final"),
    ],
    edges: [
      workflowEdge("input", "intake"),
      workflowEdge("intake", "change_analyst"),
      workflowEdge("change_analyst", "plan_context"),
      workflowEdge("plan_context", "qa_planner"),
      workflowEdge("qa_planner", "execute"),
      workflowEdge("execute", "sonar_gate"),
      workflowEdge("sonar_gate", "investigator"),
      workflowEdge("investigator", "ticket_report"),
      workflowEdge("ticket_report", "final"),
    ],
  });
}

/** Runs a ticket's QA job durably (see durable.ts): a restart continues it from its last checkpoint. */
export const runOrResumeJob = (job: Job, threadId: string) =>
  runDurable(buildWorkflow(job), { base: job.base, head: job.head, ticket: job.ticket?.key ?? "local" }, threadId, job.ticket?.key ?? "job", [model()]);

export async function runJob(job: Job, threadId: string) {
  return runOrResumeJob(job, threadId);
}
