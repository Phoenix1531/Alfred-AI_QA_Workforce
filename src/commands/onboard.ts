// alfred onboard — the first test suite, from the product map: sanity scenarios for each main page and
// regression scenarios for each flow and rule. Tirion writes them when it is installed (in a scratch worktree, so
// your checkout is untouched); otherwise Alfred's Scenario Writer agent does. Either way Alfred runs every scenario on
// the base env and keeps only the ones that pass; flows it could not cover are listed with the custom step they need.
//   flags: --writer tirion|agent  --max N (default 12)
import { execFileSync, execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { agentStep, defineWorkflow, inputStep, outputStep, tool, toolStep, workflowEdge } from "@future-agi/omega-core";
import { parse, stringify } from "yaml";
import { platform } from "../adapters/index.js";
import { MODEL_ID, model, parseJsonAnswer } from "../agents/index.js";
import { loadProject, loadScenarios, type Project } from "../config.js";
import { runDurable } from "../durable.js";
import { stepList } from "../qa/actions.js";
import { runScenario, validateScenario, type Scenario } from "../qa/runner.js";

const anyObject = { type: "object", additionalProperties: true };

const writer = {
  id: "scenario-writer",
  name: "Scenario Writer",
  model: MODEL_ID,
  instructions: `You are Alfred's Scenario Writer, a senior QA engineer writing a product's first automated test suite.
You receive the product map (features, flows, rules), the pages the app showed per role, the test accounts and the only
steps that exist. Write scenarios that a browser can run against the current product and that should PASS today:
one sanity scenario per main page (it loads and shows its key text) and regression scenarios for the main flows and
rules. Use only the listed steps and only text, labels and buttons the pages actually showed. Assertions compare against
what the page shows, never invented data. Prefer role+name, label or text targets over CSS selectors.
Each step is written as { action: <name>, ...its arguments } using exactly the argument names listed; login takes
as: <one of the accounts>. The scenarios listed under "existing" are already in the suite: never repeat their ids or
what they test; write new ones. If a flow needs a step that does not exist, do not fake it: list it under "uncovered"
with the step it would need.
Reply with one JSON object only: no prose, no markdown fences.
Shape:
{
  "scenarios": [{ "id": "SAN-…" | "REG-…", "title": string, "collection": "sanity" | "regression", "feature": string,
                  "rules": string[], "steps": [{ "action": string, ...args }] }],
  "uncovered": [{ "flow": string, "reason": string, "suggestedStep": string }]
}`,
};

function latestExplore(dir: string) {
  const runs = join(dir, "runs");
  const maps = existsSync(runs) ? readdirSync(runs).filter((d) => d.startsWith("map-") && existsSync(join(runs, d, "explore.json"))).sort() : [];
  return maps.length ? JSON.parse(readFileSync(join(runs, maps.at(-1)!, "explore.json"), "utf8")) : { note: "no app exploration yet (run alfred map)" };
}

function context(project: Project, max: number) {
  const mapFile = join(project.dir, "product-map.yaml");
  if (!existsSync(mapFile)) throw new Error("No .alfred/product-map.yaml yet: run `alfred map` first");
  return {
    app: project.config.app.name,
    productMap: readFileSync(mapFile, "utf8"),
    pages: latestExplore(project.dir),
    accounts: Object.keys(project.accounts),
    steps: stepList(project.actions),
    testData: project.config.app.testData ?? "",
    existing: loadScenarios(project.dir).map((s) => s.id),
    max,
  };
}

/** Tirion writes the scenarios in a scratch worktree with a copy of .alfred; returns the scenario files it added. */
function tirionWrite(project: Project, ctx: ReturnType<typeof context>, outDir: string): Scenario[] {
  const dir = resolve(project.repo, "..", `${basename(project.repo)}-alfred-onboard`);
  if (existsSync(dir)) execSync(`git worktree remove --force "${dir}"`, { cwd: project.repo });
  execSync(`git worktree add -q --detach "${dir}" HEAD`, { cwd: project.repo });
  cpSync(project.dir, join(dir, ".alfred"), { recursive: true, filter: (src) => !/\/(runs|\.omega)(\/|$)|\/\.env$/.test(src) });
  const before = new Set(ctx.existing);
  const prompt = `Write the first automated test scenarios for ${ctx.app} as YAML files in .alfred/scenarios/sanity/ and
.alfred/scenarios/regression/ (one scenario per file). Read .alfred/product-map.yaml (features, flows, rules) and
${join(outDir, "pages.json")} (what each page showed per role). Write at most ${ctx.max} scenarios that should PASS on
the product today: a sanity scenario per main page, regression scenarios for the main flows and rules.

Scenario format:
id: SAN-SOMETHING or REG-SOMETHING
title: One sentence
collection: sanity | regression
feature: <feature id from the product map>
rules: [rule ids]
steps:
  - { action: login, as: <one of: ${ctx.accounts.join(", ") || "none"}> }
  - ...

Steps you may use (the only ones that exist; do not add or change code):
${ctx.steps}
${ctx.testData ? `Test data: ${ctx.testData}\n` : ""}Use only text, labels and buttons the pages showed. Do not run anything; Alfred validates.
Reply with one JSON object: {"scenarios": ["ID", ...], "uncovered": [{"flow": "...", "reason": "...", "suggestedStep": "..."}]}`;
  writeFileSync(join(outDir, "pages.json"), JSON.stringify(ctx.pages, null, 2));
  const answer = join(outDir, "tirion-answer.txt");
  execFileSync("tirion", ["-C", dir, "--mode", "build", "--access", "workspace", "--reasoning-effort", "medium", "--prompt", prompt, "-o", answer], { stdio: ["ignore", "ignore", "pipe"], timeout: 1_800_000 });
  const written = loadScenarios(join(dir, ".alfred")).filter((s) => !before.has(s.id));
  execSync(`git worktree remove --force "${dir}"`, { cwd: project.repo });
  return written;
}

export function buildOnboardWorkflow(project: Project, outDir: string, opts: { useTirion: boolean; max: number }) {
  const gather = tool({
    name: "gather_context",
    description: "Collects the product map, the explored pages, the test accounts and the available steps.",
    inputSchema: anyObject,
    execute: () => JSON.parse(JSON.stringify(context(project, opts.max))),
  });

  const tirion = tool({
    name: "tirion_write",
    description: "Tirion writes the first scenarios in a scratch worktree.",
    inputSchema: anyObject,
    execute: (ctx: any) => ({ content: JSON.stringify({ scenarios: tirionWrite(project, ctx, outDir), uncovered: [] }) }),
  });

  const validate = tool({
    name: "validate_and_keep",
    description: "Runs every proposed scenario on the base env and keeps only the ones that pass.",
    inputSchema: anyObject,
    execute: async (answer: any) => {
      const proposed: Scenario[] = (parseJsonAnswer(answer.content).scenarios ?? []).slice(0, opts.max);
      const uncovered = parseJsonAnswer(answer.content).uncovered ?? [];
      const existing = new Set(loadScenarios(project.dir).map((s) => s.id));
      const env = await platform(project).envs.open("base", { ref: `origin/${project.config.app.baseBranch ?? "main"}`, port: 3206 });
      const kept: string[] = [];
      const rejected: { id: string; reason: string }[] = [];
      try {
        for (const s of proposed) {
          if (!s?.id || existing.has(s.id)) {
            rejected.push({ id: s?.id ?? "?", reason: "missing or duplicate id" });
            continue;
          }
          try {
            validateScenario(s, project.actions);
          } catch (e) {
            rejected.push({ id: s.id, reason: (e as Error).message });
            continue;
          }
          const r = await runScenario({ ...project, baseUrl: env.url, repo: env.repo }, s, join(outDir, "validation"));
          if (r.status !== "PASS") {
            rejected.push({ id: s.id, reason: `${r.status} at step ${r.failure?.step}: ${r.failure?.message}` });
            continue;
          }
          const folder = join(project.dir, "scenarios", s.collection === "sanity" ? "sanity" : "regression");
          mkdirSync(folder, { recursive: true });
          writeFileSync(join(folder, `${s.id.toLowerCase()}.yaml`), stringify({ id: s.id, title: s.title, collection: s.collection, feature: s.feature, rules: s.rules ?? [], steps: s.steps }));
          kept.push(s.id);
          existing.add(s.id);
        }
      } finally {
        env.stop();
      }
      // List the kept scenarios under their feature in the product map.
      const mapFile = join(project.dir, "product-map.yaml");
      const text = readFileSync(mapFile, "utf8");
      const map = parse(text);
      for (const s of loadScenarios(project.dir)) if (map.features?.[s.feature] && !(map.features[s.feature].scenarios ??= []).includes(s.id)) map.features[s.feature].scenarios.push(s.id);
      writeFileSync(mapFile, text.split("\n").filter((l) => l.startsWith("#")).join("\n") + "\n" + stringify(map));
      const result = { kept, rejected, uncovered, base: env.url };
      writeFileSync(join(outDir, "onboard-result.json"), JSON.stringify(result, null, 2));
      return JSON.parse(JSON.stringify(result));
    },
  });

  const write = opts.useTirion ? toolStep("tirion_write", tirion, { config: { timeout: 1_900_000 } }) : agentStep("scenario_writer", writer);
  const writeId = opts.useTirion ? "tirion_write" : "scenario_writer";
  return defineWorkflow({
    id: "alfred-onboard",
    name: "Alfred onboarding",
    steps: [inputStep("input"), toolStep("gather_context", gather), write, toolStep("validate_and_keep", validate, { config: { timeout: 1_800_000 } }), outputStep("final")],
    edges: [workflowEdge("input", "gather_context"), workflowEdge("gather_context", writeId), workflowEdge(writeId, "validate_and_keep"), workflowEdge("validate_and_keep", "final")],
  });
}

const hasTirion = () => {
  try {
    execFileSync("tirion", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

export async function onboard(dir: string, argv: string[]) {
  const { project } = await loadProject(dir);
  const writerArg = argv.includes("--writer") ? argv[argv.indexOf("--writer") + 1] : undefined;
  const useTirion = writerArg ? writerArg === "tirion" : hasTirion();
  const max = Number(argv[argv.indexOf("--max") + 1]) || 12;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = join(dir, "runs", `onboard-${stamp}`);
  mkdirSync(outDir, { recursive: true });
  console.log(`Onboarding ${project.name}: ${useTirion ? "Tirion" : "the Scenario Writer agent"} writes up to ${max} scenarios, then Alfred runs each on the base env (takes a while)…`);
  const out: any = await runDurable(buildOnboardWorkflow(project, outDir, { useTirion, max }), { app: project.name }, `onboard-${stamp}`, "onboard", useTirion ? [] : [model()]);
  const r = out.output?.content;
  if (!r?.kept) throw new Error(`Onboarding ended ${out.status}: ${JSON.stringify(out.output ?? {}).slice(0, 300)}`);
  console.log(`\nKept ${r.kept.length} scenario(s) that pass on ${r.base}: ${r.kept.join(", ") || "none"}`);
  if (r.rejected.length) console.log(`Not kept:\n${r.rejected.map((x: any) => `- ${x.id}: ${x.reason}`).join("\n")}`);
  if (r.uncovered.length) console.log(`Not covered yet (add a custom step in .alfred/actions.ts):\n${r.uncovered.map((u: any) => `- ${u.flow}: ${u.reason}${u.suggestedStep ? ` → ${u.suggestedStep}` : ""}`).join("\n")}`);
  console.log("Run `alfred doctor` to confirm, then `alfred schedule install`.");
}
