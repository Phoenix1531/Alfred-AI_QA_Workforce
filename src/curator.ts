// Suite curator: after a night, Tirion turns test-coverage gaps of passed tickets into new scenarios.
// Omega workflow: tirion_write_scenarios → validate_and_publish (Alfred re-checks everything, then opens a PR).
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createOmega, defineWorkflow, inputStep, outputStep, tool, toolStep, workflowEdge } from "@future-agi/omega-core";
import type { Project } from "./qa/actions.js";
import { startPreview, type PreviewEnv } from "./qa/env.js";

export type SuiteTask = { ticket: string; summary: string; headRef: string; runDir: string };

const anyObject = { type: "object", additionalProperties: true };
const MAX_SCENARIOS = 3;

/** Passed tickets whose planner listed acceptance criteria without a scenario. */
export function suiteTasks(laps: any[], nightDir: string): SuiteTask[] {
  return laps
    .filter((l) => l.outcome === "passed" && l.pr)
    .map((l) => ({ lap: l, plan: join(nightDir, l.ticket, "plan.json") }))
    .filter(({ plan }) => existsSync(plan) && JSON.parse(readFileSync(plan, "utf8")).gaps?.length)
    .map(({ lap, plan }) => ({
      ticket: lap.ticket,
      summary: lap.summary,
      headRef: `origin/${JSON.parse(readFileSync(join(plan, "..", "intake.json"), "utf8")).head.ref.replace(/^origin\//, "")}`,
      runDir: resolve(plan, ".."), // absolute: Tirion resolves @file paths against its -C directory
    }));
}

const PREVIEW_PORT = 3204;

function tirionPrompt(task: SuiteTask, gaps: any[], diff: string, qaCmd: string) {
  return `You are adding regression tests to Alfred, an AI QA system. Work only inside this repository.

Ticket ${task.ticket}: ${task.summary}
Its PR passed QA, but these acceptance criteria have no test scenario yet:
${gaps.map((g, i) => `${i + 1}. ${g.criterion}\n   Proposed: ${g.proposedScenario}`).join("\n")}

PR diff (the feature under test):
${diff.slice(0, 12_000)}

Do this:
1. Add at most ${MAX_SCENARIOS} new scenario YAML files under qa/targets/flexfit/scenarios/regression/ covering the criteria above.
   Follow the format of the existing files there exactly (id, title, collection: regression, feature, rules, steps).
   Use the ids proposed above when they fit. The test member account is "member".
2. Steps may only use actions defined in src/qa/actions.ts. If an action you need is missing, add it there,
   following the existing style (Playwright, throw AssertionFailure for a failed expectation), and add its line to stepText().
   Prefer accessible locators (getByLabel, getByRole, getByText). Use the app's real UI: the search box is labelled "Search classes".
3. List the new scenario ids in qa/targets/flexfit/product-profile.yaml under the matching feature and flow.
4. Do not modify or delete existing scenarios, and do not weaken any existing assertion.
5. Verify: run \`pnpm typecheck\`, then \`${qaCmd} <your new ids>\` (the PR is already running there; a run takes seconds).
   Every new scenario must PASS. If one fails because of your test, fix the test (check your expectations against the
   seeded data and the real UI first). If it fails because the feature is broken, stop and say so.
6. Do not commit. Reply with one JSON object: {"scenarios": ["ID", ...], "actionsAdded": ["name", ...], "notes": "..."}`;
}

export function buildCuratorWorkflow(task: SuiteTask, nightId: string, project: Project, publish = true) {
  const repo = process.cwd();
  const branch = `alfred/suite-${task.ticket}-${nightId.slice(6, 16)}`;
  const dir = resolve(repo, "..", `Alfred-suite-${task.ticket}`);
  const sh = (cmd: string) => execSync(cmd, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  let preview: PreviewEnv | undefined;
  const qaCmd = () => `ALFRED_TARGET_URL=${preview!.project.baseUrl} ALFRED_TARGET_REPO=${preview!.dir} pnpm -s qa flexfit`;

  const write = tool({
    name: "tirion_write_scenarios",
    description: "Tirion writes new regression scenarios for uncovered acceptance criteria in an isolated worktree.",
    inputSchema: anyObject,
    execute: async () => {
      preview = await startPreview(project, task.headRef, PREVIEW_PORT);
      if (existsSync(dir)) execSync(`git worktree remove --force "${dir}"`, { cwd: repo });
      execSync(`git worktree add -q -B ${branch} "${dir}" HEAD`, { cwd: repo });
      symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
      const gaps = JSON.parse(readFileSync(join(task.runDir, "plan.json"), "utf8")).gaps;
      const diff = JSON.parse(readFileSync(join(task.runDir, "intake.json"), "utf8")).diff;
      const promptFile = join(task.runDir, "tirion-task.md");
      writeFileSync(promptFile, tirionPrompt(task, gaps, diff, qaCmd()));
      const answerFile = join(task.runDir, "tirion-answer.txt");
      try {
        execFileSync("tirion", ["-C", dir, "--mode", "build", "--access", "workspace", "--prompt", `@${promptFile}`, "-o", answerFile], {
          stdio: ["ignore", "ignore", "pipe"],
          timeout: 1_200_000,
        });
      } catch (e) {
        preview?.stop();
        throw e;
      }
      return { answer: readFileSync(answerFile, "utf8").slice(-2000) };
    },
  });

  const validate = tool({
    name: "validate_and_publish",
    description: "Re-checks Tirion's change (typecheck, only new scenarios, all pass on the PR) and opens a PR to Alfred.",
    inputSchema: anyObject,
    execute: (prev: any): any => {
      const changes = sh("git status --porcelain").split("\n").filter(Boolean);
      const touchedExisting = changes.filter((l) => /^ ?[MD]/.test(l) && l.includes("/scenarios/"));
      const added = changes
        .filter((l) => l.startsWith("??"))
        .flatMap((l) => (l.endsWith("/") ? sh(`git ls-files --others --exclude-standard ${l.slice(3)}`).split("\n") : [l.slice(3)]))
        .filter((f) => /scenarios\/.*\.yaml$/.test(f));
      const ids = added.map((f) => readFileSync(join(dir, f), "utf8").match(/^id:\s*(\S+)/m)?.[1]).filter(Boolean) as string[];
      const reject = (reason: string) => {
        preview?.stop();
        return { status: "rejected", reason, scenarios: ids, tirion: prev.content?.answer };
      };

      if (touchedExisting.length) return reject(`changed existing scenarios: ${touchedExisting.join(", ")}`);
      if (!ids.length) return reject("no new scenarios were added");
      try {
        sh("pnpm -s typecheck");
      } catch (e: any) {
        return reject(`typecheck failed: ${String(e.stdout ?? e.message).slice(0, 300)}`);
      }
      let qa = "";
      try {
        qa = sh(`${qaCmd()} ${ids.join(" ")}`);
      } catch (e: any) {
        return reject(`new scenarios do not pass on ${task.headRef}: ${String(e.stdout ?? e.message).slice(0, 400)}`);
      } finally {
        preview?.stop();
      }

      sh("git add -A qa src");
      execFileSync("git", ["commit", "-q", "-m", `Add regression scenarios for ${task.ticket}\n\nWritten by Tirion, validated by Alfred on ${task.headRef}: ${ids.join(", ")}`], { cwd: dir });
      if (!publish) return { status: "validated", scenarios: ids, branch, tirion: prev.content?.answer };
      sh(`git push -q -u origin ${branch}`);
      const body = [
        `Coverage for **${task.ticket}: ${task.summary}**, from tonight's Alfred nightly QA run.`,
        "",
        `Written by Tirion; validated by Alfred (typecheck + all new scenarios PASS on \`${task.headRef}\`):`,
        "```",
        qa.split("\n").filter((l) => /PASS|FAIL|BLOCKED/.test(l)).join("\n"),
        "```",
      ].join("\n");
      const pr = execFileSync("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", `Alfred suite: scenarios for ${task.ticket}`, "--body", body], { cwd: dir, encoding: "utf8" }).trim();
      return { status: "published", scenarios: ids, pr, tirion: prev.content?.answer };
    },
  });

  return defineWorkflow({
    id: "alfred-suite-curator",
    name: "Alfred suite curator",
    steps: [inputStep("input"), toolStep("tirion_write_scenarios", write, { config: { timeout: 1_300_000 } }), toolStep("validate_and_publish", validate, { config: { timeout: 600_000 } }), outputStep("final")],
    edges: [workflowEdge("input", "tirion_write_scenarios"), workflowEdge("tirion_write_scenarios", "validate_and_publish"), workflowEdge("validate_and_publish", "final")],
  });
}

export async function curateSuite(task: SuiteTask, nightId: string, project: Project, publish = true) {
  const out = await createOmega({} as any).runWorkflow(buildCuratorWorkflow(task, nightId, project, publish), { ticket: task.ticket } as any);
  const output: any = out.output;
  return { ticket: task.ticket, omegaRun: out.id, ...(output?.content ?? { status: "error", reason: output?.error ?? out.status }) };
}
