// Alfred's QA job for one ticket as an Omega workflow:
// intake → Change Analyst → plan context → QA Planner → execute (base vs head, rerun failures)
// → SonarQube gate → Investigator → Jira report (bugs + transition).
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  agentStep,
  createOmega,
  createWorkflowCheckpointer,
  defineWorkflow,
  FileWorkflowRunStore,
  inputStep,
  outputStep,
  tool,
  toolStep,
  workflowEdge,
} from "@future-agi/omega-core";
import { changeAnalyst, investigator, model, parseJsonAnswer, qaPlanner } from "./agents/index.js";
import * as jira from "./integrations/jira.js";
import { prGate, type SonarGate } from "./integrations/sonar.js";
import { stepText, type Project } from "./qa/actions.js";
import { remoteEnv, startPreview } from "./qa/env.js";
import { runScenario, type Scenario, type ScenarioResult } from "./qa/runner.js";

export type Job = {
  runDir: string;
  targetDir: string;
  project: Project;
  scenarios: Scenario[];
  base: string;
  head: string;
  ticket: string; // ticket text: summary, description, acceptance criteria
  jira?: { key: string; url: string }; // set for Jira-driven jobs: enables bug filing and transitions
  pr?: { number: number; url: string };
};

const MAX_DIFF_CHARS = 20_000;
const PORTS = { base: 3201, head: 3202 };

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

function sonarText(g: SonarGate) {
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

  const intake = tool({
    name: "intake",
    description: "Collects the ticket, PR diff, product profile and scenario index for a QA job.",
    inputSchema: anyObject,
    execute: () => {
      const diff = git(`diff ${job.base}...${job.head}`);
      const work = {
        base: { ref: job.base, sha: git(`rev-parse ${job.base}`) },
        head: { ref: job.head, sha: git(`rev-parse ${job.head}`) },
        commits: git(`log --format=%s ${job.base}..${job.head}`).split("\n").filter(Boolean),
        ticket: job.ticket,
        diff: diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n…(diff truncated)` : diff,
        productProfile: readFileSync(join(job.targetDir, "product-profile.yaml"), "utf8"),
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
    description: "Runs the selected scenarios with Playwright against base and head previews and compares them.",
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
      for (const side of ["base", "head"] as const) {
        // Hosted: base = staging (main), head = QA (shared by every ticket in the night, so the Investigator
        // weighs the PR diff to judge whether a failure is this ticket's). Local: a preview per git ref.
        const env = job.project.envs
          ? await remoteEnv(job.project, job.project.envs[side])
          : await startPreview(job.project, job[side], PORTS[side]);
        shas[side] = env.sha;
        try {
          for (const s of selected) {
            let r = await runScenario(env.project, s, join(job.runDir, side));
            // Investigator's first move: a PR failure must reproduce on a clean rerun before it can become a bug.
            if (side === "head" && r.status === "FAIL") {
              const rerun = await runScenario(env.project, s, join(job.runDir, "head-rerun"));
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
          steps: s.steps.map(stepText),
        };
      });
      save(job, "results.json", { shas, comparison, results });
      // What the Investigator needs: the ticket, the change, and only the scenarios that did not pass.
      const changeContext = JSON.parse(readFileSync(join(job.runDir, "change-context.json"), "utf8"));
      return JSON.parse(
        JSON.stringify({
          ticket: job.ticket,
          change: changeContext.summary,
          diff: JSON.parse(readFileSync(join(job.runDir, "intake.json"), "utf8")).diff.slice(0, 8_000), // evidence for the likely cause
          notPassing: comparison.filter((c) => c.verdict !== "ok"),
        }),
      ); // drop undefined fields: tool output must be JSON
    },
  });

  const sonarGate = tool({
    name: "sonar_gate",
    description: "Reads the PR's SonarQube quality gate and new issues, and adds them to what the Investigator sees.",
    inputSchema: anyObject,
    execute: async (prev: any) => {
      // Sonar analyses the PR's own commit, not the QA deploy (which merges every ticket of the night).
      const { head } = JSON.parse(readFileSync(join(job.runDir, "intake.json"), "utf8"));
      const sonar = job.pr ? await prGate(job.project.sonar, job.pr.number, head.sha) : null;
      save(job, "sonar.json", sonar);
      return JSON.parse(JSON.stringify({ ...prev, sonar }));
    },
  });

  const jiraReport = tool({
    name: "jira_report",
    description: "Files confirmed bugs in Jira, comments the results on the ticket and moves it to Done or back to In Progress.",
    inputSchema: anyObject,
    execute: async (answer: any) => {
      const { shas, comparison } = JSON.parse(readFileSync(join(job.runDir, "results.json"), "utf8"));
      const sonar = JSON.parse(readFileSync(join(job.runDir, "sonar.json"), "utf8"));
      const investigation = parseJsonAnswer(answer.content);
      save(job, "investigation.json", investigation);
      const finding = (id: string) => investigation.findings?.find((f: any) => f.id === id);
      const isDefect = (c: any) => ["regression", "product-defect"].includes(finding(c.id)?.classification ?? "regression");
      const bugs: { key: string; created: boolean; scenario: string; verdict: string }[] = [];
      if (!job.jira) return { outcome: "no-ticket", bugs, comparison, investigation, sonar };

      for (const c of comparison.filter((c: any) => (c.verdict === "regression" || c.verdict === "pre-existing") && isDefect(c))) {
        const regression = c.verdict === "regression";
        const f = finding(c.id) ?? {};
        const bug = await jira.createBug({
          summary: `${f.title ?? c.title} — ${regression ? `broken by PR #${job.pr?.number}` : "fails on main too"}`,
          relatesTo: job.jira.key,
          // Regressions are per ticket; a pre-existing bug is filed once, whichever ticket finds it.
          dedupeLabel: regression ? `alfred-${job.jira.key}-${c.id}` : `alfred-preexisting-${c.id}`,
          description: [
            `Found by Alfred while testing ${job.jira.key}${job.pr ? ` (${job.pr.url})` : ""}.`,
            ...(f.impact ? [`Impact (${f.severity ?? "major"}): ${f.impact}`] : []),
            ...(f.suspectedCause ? [`Suspected cause: ${f.suspectedCause}`] : []),
            `Verdict: ${regression ? "REGRESSION: passes on main, fails on the PR" : "PRE-EXISTING: fails on main and on the PR"}.`,
            `Tested commits: main ${shas.base.slice(0, 7)}, PR ${shas.head.slice(0, 7)}. Scenario: ${c.id}.`,
            "",
            "Steps to reproduce:",
            ...c.steps.map((t: string, i: number) => `${i + 1}. ${t}`),
            "",
            `Fails at step ${c.failure.step}: ${c.failure.message} (reproduced on a clean rerun)`,
            `Expected: ${JSON.stringify(c.failure.expected)}`,
            `Actual: ${JSON.stringify(c.failure.actual)}`,
          ].join("\n"),
        });
        if (bug.created && c.screenshot) await jira.attach(bug.key, c.screenshot);
        bugs.push({ ...bug, scenario: c.id, verdict: c.verdict, title: f.title ?? c.title, severity: f.severity ?? "major" } as any);
      }

      // A failing SonarQube quality gate blocks the ticket even when every browser test passed.
      const failed = comparison.some((c: any) => c.verdict === "regression" && isDefect(c)) || sonar?.status === "ERROR";
      const unsure = comparison.some((c: any) => ["blocked", "needs-review", "flaky"].includes(c.verdict) || (c.verdict === "regression" && !isDefect(c)));
      const outcome = failed ? "failed" : unsure ? "needs-review" : "passed";
      const icon = { ok: "✅", regression: "❌", "pre-existing": "⚠️", flaky: "〰️", blocked: "⛔", "needs-review": "❓" } as Record<string, string>;
      await jira.comment(job.jira.key, [
        `Alfred nightly QA run: ${outcome.toUpperCase()}${job.pr ? ` — ${job.pr.url}` : ""}`,
        ...(investigation.summary ? [investigation.summary] : []),
        `main ${shas.base.slice(0, 7)} vs PR ${shas.head.slice(0, 7)}`,
        ...comparison.map((c: any) => `${icon[c.verdict]} ${c.id}: ${c.verdict}${c.failure ? ` (${c.failure.message})` : ""}`),
        ...(bugs.length ? ["", "Bugs: " + bugs.map((b) => `${b.key} (${b.verdict})`).join(", ")] : []),
        ...(sonar ? ["", sonarText(sonar)] : []),
      ].join("\n"));
      if (outcome === "passed") await jira.transition(job.jira.key, "Done");
      if (outcome === "failed") await jira.transition(job.jira.key, "In Progress");
      // needs-review: stays in Ready for QA for a human.

      const report = { ticket: job.jira.key, outcome, bugs, investigation, sonar, comparison: comparison.map(({ steps, ...c }: any) => c) };
      save(job, "jira-report.json", report);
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
      toolStep("jira_report", jiraReport),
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
      workflowEdge("investigator", "jira_report"),
      workflowEdge("jira_report", "final"),
    ],
  });
}

/** Runs one QA job through Omega, checkpointed in .omega/workflow-runs.json; returns the Omega run. */
const runStore = () => new FileWorkflowRunStore(".omega/workflow-runs.json");

export async function runJob(job: Job, threadId: string) {
  const app = createOmega({ providers: [model()] } as any);
  return app.runWorkflow(buildWorkflow(job), { base: job.base, head: job.head, ticket: job.jira?.key ?? "local" } as any, {
    threadId,
    checkpointer: createWorkflowCheckpointer({ store: runStore() }),
  } as any);
}

/**
 * Runs the job, or continues it if an earlier run of this thread was cut off (power loss, kill): Omega resumes
 * from the last checkpoint, so finished steps are not repeated. A run that already succeeded is returned as is.
 * Steps that re-run must be safe to repeat: test data is reset per scenario and Jira writes are deduplicated.
 */
export async function runOrResumeJob(job: Job, threadId: string) {
  const [last] = ((await (runStore() as any).listByThread(threadId)) ?? []).sort((a: any, b: any) => b.updatedAt.localeCompare(a.updatedAt));
  if (last?.status === "succeeded") return { ...last.run, resumed: false };
  const checkpoint = last?.run?.checkpoints?.at(-1);
  if (!checkpoint) return { ...(await runJob(job, threadId)), resumed: false };
  console.log(`    ↻ resuming Omega run ${last.id} from its last checkpoint (${last.run.steps.length} steps already done)`);
  const app = createOmega({ providers: [model()] } as any);
  const out = await app.resumeWorkflow(buildWorkflow(job), last.input?.input ?? { base: job.base, head: job.head }, {
    checkpoint,
    previousSteps: last.run.steps,
    previousCheckpoints: last.run.checkpoints,
    runId: last.id,
  } as any);
  return { ...out, resumed: true };
}
