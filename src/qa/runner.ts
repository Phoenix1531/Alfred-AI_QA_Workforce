import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { parse } from "yaml";
import { actions, AssertionFailure, type Project, type Step } from "./actions.js";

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

export function loadTarget(dir: string) {
  const project: Project = parse(readFileSync(join(dir, "project.yaml"), "utf8"));
  project.repo = resolve(dir, project.repo);
  // Point at an already-running preview (used by the suite curator so Tirion's checks take seconds, not minutes).
  if (process.env.ALFRED_TARGET_URL) {
    project.baseUrl = process.env.ALFRED_TARGET_URL;
    // A hosted test env (staging, QA) resets its data over HTTP, not with a local shell command.
    if (project.envs) project.reset = project.envs.reset;
  }
  if (process.env.ALFRED_TARGET_REPO) project.repo = process.env.ALFRED_TARGET_REPO;
  for (const url of [project.baseUrl, project.envs?.base, project.envs?.head].filter(Boolean) as string[]) {
    const host = new URL(url).hostname;
    // Safety: Alfred only tests local hosts or ones named as a test env (staging.x, flexfit-qa.up.railway.app, ...).
    if (!["localhost", "127.0.0.1"].includes(host) && !/(^|[.-])(staging|qa|preview)[.-]/.test(host)) {
      throw new Error(`Refusing to test a host not named as a test environment: ${host}`);
    }
  }
  const scenarios = readdirSync(join(dir, "scenarios"), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".yaml"))
    .map((f) => parse(readFileSync(join(dir, "scenarios", f), "utf8")) as Scenario);
  return { project, scenarios };
}

export function validateScenario(s: Scenario) {
  const unknown = s.steps.filter((st) => !(st.action in actions)).map((st) => st.action);
  if (unknown.length) throw new Error(`${s.id}: unknown actions ${unknown.join(", ")}`);
}

/** Known test data before each scenario: an HTTP reset path on hosted envs, else a shell command in the repo. */
export async function resetData(project: Project) {
  if (!project.reset) return;
  if (!project.reset.startsWith("/")) return void execSync(project.reset, { cwd: project.repo, stdio: "ignore" });
  const res = await fetch(new URL(project.reset, project.baseUrl), {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.ALFRED_RESET_TOKEN ?? ""}` },
  });
  if (!res.ok) throw new Error(`Test data reset failed on ${project.baseUrl}: ${res.status}`);
}

export async function runScenario(project: Project, scenario: Scenario, outDir: string): Promise<ScenarioResult> {
  validateScenario(scenario);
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
  const ctx = { page, project, vars: {} as Record<string, any> };

  for (const [i, step] of scenario.steps.entries()) {
    const started = Date.now();
    const screenshot = join(dir, `${String(i + 1).padStart(2, "0")}-${step.action}.png`);
    let error: unknown;
    try {
      await actions[step.action](ctx, step);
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
