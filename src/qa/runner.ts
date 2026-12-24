import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import type { Project } from "../config.js";
import { AssertionFailure, open, type ActionSet, type Ctx, type Step } from "./actions.js";

export type Scenario = {
  id: string;
  title: string;
  collection: "sanity" | "regression" | "change";
  feature: string;
  rules?: string[];
  steps: Step[];
};

export type StepResult = { action: string; status: "PASS" | "FAIL" | "ERROR"; ms: number; screenshot: string; error?: string };

export type ScenarioResult = {
  id: string;
  title: string;
  status: "PASS" | "FAIL" | "BLOCKED";
  failure?: { step: number; message: string; expected?: unknown; actual?: unknown };
  steps: StepResult[];
  trace: string;
  consoleErrors: string[];
  networkErrors: string[];
};

export function validateScenario(s: Scenario, set: ActionSet) {
  const unknown = s.steps.filter((st) => !(st.action in set.run)).map((st) => st.action);
  if (unknown.length) throw new Error(`${s.id}: unknown steps ${unknown.join(", ")}`);
}

/** Known test data before each scenario: an HTTP reset on hosted envs, else a shell command in the checkout. */
export async function resetData(project: Project) {
  const r = project.reset;
  if (!r) return;
  if (r.command) return void execSync(r.command, { cwd: project.repo, stdio: "ignore" });
  if (!r.post) return;
  const res = await fetch(new URL(r.post, project.baseUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${process.env[r.tokenEnv ?? "ALFRED_RESET_TOKEN"] ?? ""}` },
  });
  if (!res.ok) throw new Error(`Test data reset failed on ${project.baseUrl}: ${res.status}`);
}

export async function runScenario(project: Project, scenario: Scenario, outDir: string): Promise<ScenarioResult> {
  validateScenario(scenario, project.actions);
  const dir = join(outDir, scenario.id);
  mkdirSync(dir, { recursive: true });
  await resetData(project);

  const browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: project.baseUrl });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const networkErrors: string[] = [];
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("response", (r) => r.status() >= 400 && networkErrors.push(`${r.status()} ${r.request().method()} ${r.url()}`));

  const result: ScenarioResult = {
    id: scenario.id,
    title: scenario.title,
    status: "PASS",
    steps: [],
    trace: join(dir, "trace.zip"),
    consoleErrors,
    networkErrors,
  };
  const ctx: Ctx = {
    page,
    project,
    vars: {},
    open: (path) => open(page, path),
    fail: (message, expected, actual) => new AssertionFailure(message, expected, actual),
  };

  for (const [i, step] of scenario.steps.entries()) {
    const started = Date.now();
    const screenshot = join(dir, `${String(i + 1).padStart(2, "0")}-${step.action}.png`);
    let error: unknown;
    try {
      await project.actions.run[step.action](ctx, step);
    } catch (e) {
      error = e;
    }
    await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
    const failed = error instanceof AssertionFailure ? error : null;
    result.steps.push({
      action: step.action,
      status: error ? (failed ? "FAIL" : "ERROR") : "PASS",
      ms: Date.now() - started,
      screenshot,
      error: error ? String((error as Error).message) : undefined,
    });
    if (error) {
      // Only an explicit assertion is a defect candidate; anything else blocks the scenario.
      result.status = failed ? "FAIL" : "BLOCKED";
      result.failure = {
        step: i + 1,
        message: (error as Error).message,
        ...(failed && { expected: failed.expected, actual: failed.actual }),
      };
      break;
    }
  }

  await context.tracing.stop({ path: result.trace });
  await browser.close();
  return result;
}
