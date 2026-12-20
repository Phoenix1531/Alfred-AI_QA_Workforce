// Alfred's QA job as an Omega workflow: intake → Change Analyst → plan context → QA Planner → execute (base vs head).
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentStep, defineWorkflow, inputStep, outputStep, tool, toolStep, workflowEdge } from "@future-agi/omega-core";
import { changeAnalyst, parseJsonAnswer, qaPlanner } from "./agents/index.js";
import type { Project } from "./qa/actions.js";
import { startPreview } from "./qa/env.js";
import { runScenario, type Scenario, type ScenarioResult } from "./qa/runner.js";

export type Job = {
  runDir: string;
  targetDir: string;
  project: Project;
  scenarios: Scenario[];
  base: string;
  head: string;
  ticket: string;
};

const MAX_DIFF_CHARS = 20_000;
const PORTS = { base: 3201, head: 3202 };

const save = (job: Job, file: string, data: unknown) =>
  writeFileSync(join(job.runDir, file), JSON.stringify(data, null, 2));

const anyObject = { type: "object", additionalProperties: true };

export type Verdict = "ok" | "regression" | "pre-existing" | "blocked" | "needs-review";

export function verdict(base: ScenarioResult["status"] | undefined, head: ScenarioResult["status"]): Verdict {
  if (head === "PASS") return "ok";
  if (head === "FAIL" && base === "PASS") return "regression";
  if (head === "FAIL" && base === "FAIL") return "pre-existing";
  if (head === "BLOCKED") return "blocked";
  return "needs-review";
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
        ticket: readFileSync(job.ticket, "utf8"),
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
        const env = await startPreview(job.project, job[side], PORTS[side]);
        shas[side] = env.sha;
        try {
          for (const s of selected) results[side].push(await runScenario(env.project, s, join(job.runDir, side)));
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
          verdict: verdict(base.status, head.status),
          failure: head.failure,
        };
      });
      save(job, "results.json", { shas, comparison, results });
      return JSON.parse(JSON.stringify({ shas, comparison })); // drop undefined fields: tool output must be JSON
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
      outputStep("final"),
    ],
    edges: [
      workflowEdge("input", "intake"),
      workflowEdge("intake", "change_analyst"),
      workflowEdge("change_analyst", "plan_context"),
      workflowEdge("plan_context", "qa_planner"),
      workflowEdge("qa_planner", "execute"),
      workflowEdge("execute", "final"),
    ],
  });
}
