// Suite curator: after a night, Tirion grows the regression suite. Two kinds of job, each its own Omega workflow
// (tirion_write_scenarios → validate_and_publish) in its own git worktree:
//   coverage: a passed ticket's acceptance criteria that no scenario covers → new scenarios that PASS on QA
//   bug:      a confirmed regression → one new scenario that exposes it another way: FAILS on QA, PASSES on staging
// Alfred re-checks everything Tirion writes; only validated scenarios are committed.
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { defineWorkflow, inputStep, outputStep, tool, toolStep, workflowEdge } from "@future-agi/omega-core";
import { runDurable } from "./durable.js";
import type { Project } from "./qa/actions.js";
import { startPreview, type PreviewEnv } from "./qa/env.js";

export type SuiteTask = {
  kind: "coverage" | "bug";
  key: string; // ticket key (coverage) or bug key (bug): names the branch and worktree
  ticket: string;
  summary: string;
  headRef: string;
  runDir: string;
  feature: string; // product-profile feature the new scenarios belong to
  bug?: { title: string; scenario: string; steps: string[]; failure: any };
};

const anyObject = { type: "object", additionalProperties: true };
const MAX_SCENARIOS = 2;
const PREVIEW_PORT = 3204;
const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));

/** Bugs first (each confirmed regression), then passed tickets with coverage gaps, most gaps first. */
export function suiteTasks(laps: any[], nightDir: string): SuiteTask[] {
  const base = (l: any) => {
    const runDir = resolve(nightDir, l.ticket); // absolute: Tirion runs in another directory
    return {
      ticket: l.ticket,
      summary: l.summary,
      headRef: `origin/${read(join(runDir, "intake.json")).head.ref.replace(/^origin\//, "")}`,
      runDir,
      feature: read(join(runDir, "change-context.json")).affectedFeatures?.[0] ?? "",
    };
  };
  const has = (l: any, file: string) => existsSync(join(nightDir, l.ticket, file));
  const bugs: SuiteTask[] = laps
    .filter((l) => l.outcome === "failed" && l.pr && has(l, "results.json"))
    .flatMap((l) => {
      const { comparison } = read(join(nightDir, l.ticket, "results.json"));
      return (l.bugs ?? [])
        .filter((b: any) => b.verdict === "regression")
        .map((b: any) => {
          const c = comparison.find((x: any) => x.id === b.scenario) ?? {};
          return { ...base(l), kind: "bug" as const, key: b.key, bug: { title: b.title, scenario: b.scenario, steps: c.steps ?? [], failure: c.failure } };
        });
    });
  const coverage: SuiteTask[] = laps
    .filter((l) => l.outcome === "passed" && l.pr && has(l, "plan.json") && read(join(nightDir, l.ticket, "plan.json")).gaps?.length)
    .map((l) => ({ ...base(l), kind: "coverage" as const, key: l.ticket }))
    .sort((a, b) => read(join(b.runDir, "plan.json")).gaps.length - read(join(a.runDir, "plan.json")).gaps.length);
  return [...bugs, ...coverage].slice(0, Number(process.env.ALFRED_TIRION_MAX ?? Infinity));
}

function tirionPrompt(task: SuiteTask, diff: string, qaCmd: string, actionList: string) {
  const goal =
    task.kind === "bug"
      ? `Bug ${task.key} (found while testing ${task.ticket}: ${task.summary}): ${task.bug!.title}
Alfred's scenario ${task.bug!.scenario} found it with these steps:
${task.bug!.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}
It failed at step ${task.bug!.failure?.step}: ${task.bug!.failure?.message}

Write ONE new scenario that exposes the same defect in a different way (another path, value or order of
actions), so the suite keeps catching it if it comes back. It must FAIL on QA (where the bug is) and PASS on
staging (main, where it is not). Do not copy ${task.bug!.scenario}.`
      : `Ticket ${task.ticket}: ${task.summary}
These acceptance criteria have no scenario yet:
${read(join(task.runDir, "plan.json")).gaps.map((g: any, i: number) => `${i + 1}. ${g.criterion}`).join("\n")}

Write at most ${MAX_SCENARIOS} scenarios covering them (one per criterion). They must PASS on QA.`;
  return `Add regression test scenarios to this repository (Alfred, an AI QA system). This is a small, focused job:
write YAML files only, verify them, done. Do not explore beyond the files named here and do not write scripts.
To read a file, use the shell (\`cat <file>\`): the read_slice tool fails on YAML files in this setup.

${goal}

PR diff (the change under test):
${diff.slice(0, 8_000)}

Scenario format (see the files in qa/targets/flexfit/scenarios/regression/):
id: REG-SOMETHING
title: One sentence
collection: regression
feature: ${task.feature}
rules: [rule-ids from qa/targets/flexfit/product-profile.yaml]
steps:
  - { action: login, as: member }
  - ...

Actions you may use (the only ones that exist; do not add or change code):
${actionList}

Assertions compare against what the page shows. Seed data includes classes "Sunrise Yoga", "Spin Room",
trainer "Arjun Mehta", room "Studio B"; the member account starts with 10 credits.

Do this:
1. Write the scenario file(s) in qa/targets/flexfit/scenarios/regression/.
2. Add the new ids to the scenarios list of feature ${task.feature} in qa/targets/flexfit/product-profile.yaml.
3. Run \`${qaCmd} <your new ids>\` against QA (it takes seconds per scenario). ${task.kind === "bug" ? "Your scenario must FAIL with an assertion (not BLOCKED)." : "All must PASS."} Fix your YAML if not.
4. Do not commit. Reply with one JSON object: {"scenarios": ["ID", ...], "notes": "..."}`;
}

/** Runs scenarios with the qa CLI and returns each id's status (PASS / FAIL / BLOCKED). */
function runQa(cmd: string, ids: string[], cwd: string) {
  let out = "";
  try {
    out = execSync(`${cmd} ${ids.join(" ")}`, { cwd, encoding: "utf8", stdio: "pipe" });
  } catch (e: any) {
    out = String(e.stdout ?? ""); // a FAIL exits non-zero; the per-scenario lines are what count
  }
  const status = new Map([...out.matchAll(/^(PASS|FAIL|BLOCKED)\s+(\S+)/gm)].map((m) => [m[2], m[1]]));
  return { out, status: (id: string) => status.get(id) ?? "MISSING" };
}

export function buildCuratorWorkflow(task: SuiteTask, nightId: string, project: Project, publish = true) {
  const repo = process.cwd();
  const branch = `alfred/suite-${task.key}-${nightId.slice(6, 16)}`;
  const dir = resolve(repo, "..", `Alfred-suite-${task.key}`);
  const sh = (cmd: string) => execSync(cmd, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  let preview: PreviewEnv | undefined;
  // Hosted: QA (with the change) and staging (main) on Railway, data reset over HTTP. Local: a preview of the PR.
  const qaUrl = () => project.envs?.head ?? preview!.project.baseUrl;
  const qaCmd = (url = qaUrl()) => `ALFRED_TARGET_URL=${url}${preview ? ` ALFRED_TARGET_REPO=${preview.dir}` : ""} pnpm -s qa flexfit`;

  const write = tool({
    name: "tirion_write_scenarios",
    description: "Tirion writes new regression scenarios (coverage gaps or a bug reproduction) in an isolated worktree.",
    inputSchema: anyObject,
    execute: async () => {
      if (!project.envs) preview = await startPreview(project, task.headRef, PREVIEW_PORT);
      if (existsSync(dir)) execSync(`git worktree remove --force "${dir}"`, { cwd: repo });
      execSync(`git worktree add -q -B ${branch} "${dir}" HEAD`, { cwd: repo });
      symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
      const diff = read(join(task.runDir, "intake.json")).diff;
      const promptFile = join(task.runDir, `tirion-${task.key}.md`);
      const { actions, stepText } = await import("./qa/actions.js");
      const actionList = Object.keys(actions)
        .map((a) => `- ${a}: ${stepText({ action: a, as: "member", path: "/schedule", text: "<text>", query: "<query>", save: "<name>", total: "<name>", status: "<status>", equals: "<name>", booking: "<name>" })}`)
        .join("\n");
      writeFileSync(promptFile, tirionPrompt(task, diff, qaCmd(), actionList));
      const answerFile = join(task.runDir, `tirion-${task.key}-answer.txt`);
      const hosts = project.envs ? [project.envs.head, project.envs.base].map((u) => new URL(u).hostname) : ["localhost", "127.0.0.1"];
      try {
        execFileSync("tirion", ["-C", dir, "--mode", "build", "--access", "workspace", `--allow-network=${hosts.join(",")}`, "--reasoning-effort", "medium",
          // Inline, not @file: an attached file outside the worktree makes Tirion treat that folder as the project.
          "--prompt", readFileSync(promptFile, "utf8"), "-o", answerFile], {
          stdio: ["ignore", "ignore", "pipe"],
          timeout: 2_100_000, // Tirion takes 10–20 min per job
        });
      } catch (e) {
        // A timeout after Tirion wrote files is not fatal: validation below is the real gate.
        if (!sh("git status --porcelain qa")) {
          preview?.stop();
          throw e;
        }
        writeFileSync(answerFile, `Tirion stopped early (${(e as Error).message.split("\n")[0]}); validating what it wrote.`);
      }
      return { answer: readFileSync(answerFile, "utf8").slice(-2000) };
    },
  });

  const validate = tool({
    name: "validate_and_publish",
    description: "Re-checks Tirion's change (only new scenarios, typecheck, the right results on QA and staging) and commits it.",
    inputSchema: anyObject,
    execute: (prev: any): any => {
      const changes = sh("git status --porcelain").split("\n").filter(Boolean);
      // Tirion may only add scenarios and list them in the product profile; nothing else may change.
      const touchedExisting = changes.filter((l) => /^ ?[MD]/.test(l) && !l.endsWith("product-profile.yaml"));
      const added = changes
        .filter((l) => l.startsWith("??"))
        .flatMap((l) => (l.endsWith("/") ? sh(`git ls-files --others --exclude-standard ${l.slice(3)}`).split("\n") : [l.slice(3)]))
        .filter((f) => /scenarios\/.*\.yaml$/.test(f));
      const ids = added.map((f) => readFileSync(join(dir, f), "utf8").match(/^id:\s*(\S+)/m)?.[1]).filter(Boolean) as string[];
      const reject = (reason: string) => {
        preview?.stop();
        return { status: "rejected", kind: task.kind, bug: task.kind === "bug" ? task.key : undefined, reason, scenarios: ids, tirion: prev.content?.answer };
      };

      if (touchedExisting.length) return reject(`changed files it may not touch: ${touchedExisting.join(", ")}`);
      if (!ids.length) return reject("no new scenarios were added");
      try {
        sh("pnpm -s typecheck");
      } catch (e: any) {
        return reject(`typecheck failed: ${String(e.stdout ?? e.message).slice(0, 300)}`);
      }
      const qa = runQa(qaCmd(), ids, dir);
      const evidence: string[] = [qa.out];
      if (task.kind === "coverage") {
        const bad = ids.filter((id) => qa.status(id) !== "PASS");
        if (bad.length) return reject(`not passing on QA: ${bad.map((id) => `${id} ${qa.status(id)}`).join(", ")}`);
      } else {
        // A bug reproduction is only real if it fails where the bug is and passes where it is not.
        const staging = project.envs ? runQa(qaCmd(project.envs.base), ids, dir) : undefined;
        if (staging) evidence.push(staging.out);
        const bad = ids.filter((id) => qa.status(id) !== "FAIL" || (staging && staging.status(id) !== "PASS"));
        if (bad.length) return reject(`does not reproduce the bug: ${bad.map((id) => `${id} QA ${qa.status(id)}${staging ? `, staging ${staging.status(id)}` : ""}`).join("; ")}`);
      }
      preview?.stop();

      sh("git add -A qa");
      const what = task.kind === "bug" ? `reproduction for ${task.key}` : `coverage for ${task.ticket}`;
      execFileSync("git", ["commit", "-q", "-m", `Add regression scenarios: ${what}\n\nWritten by Tirion, validated by Alfred: ${ids.join(", ")}`], { cwd: dir });
      const result = { kind: task.kind, bug: task.kind === "bug" ? task.key : undefined, scenarios: ids, branch, tirion: prev.content?.answer };
      if (!publish) return { status: "validated", ...result };
      sh(`git push -q -u origin ${branch}`);
      const body = [
        task.kind === "bug"
          ? `Reproduction for bug **${task.key}: ${task.bug!.title}** (found while testing ${task.ticket}).`
          : `Coverage for **${task.ticket}: ${task.summary}**.`,
        "",
        `Written by Tirion during the Alfred nightly QA run; validated by Alfred (${task.kind === "bug" ? "fails on QA, passes on staging" : "passes on QA"}):`,
        "```",
        evidence.join("\n").split("\n").filter((l) => /^(PASS|FAIL|BLOCKED)/.test(l)).join("\n"),
        "```",
      ].join("\n");
      const pr = execFileSync("gh", ["pr", "create", "--base", "main", "--head", branch, "--title", `Alfred suite: ${what}`, "--body", body], { cwd: dir, encoding: "utf8" }).trim();
      return { status: "published", ...result, pr };
    },
  });

  return defineWorkflow({
    id: "alfred-suite-curator",
    name: "Alfred suite curator",
    steps: [inputStep("input"), toolStep("tirion_write_scenarios", write, { config: { timeout: 2_400_000 } }), toolStep("validate_and_publish", validate, { config: { timeout: 600_000 } }), outputStep("final")],
    edges: [workflowEdge("input", "tirion_write_scenarios"), workflowEdge("tirion_write_scenarios", "validate_and_publish"), workflowEdge("validate_and_publish", "final")],
  });
}

export async function curateSuite(task: SuiteTask, nightId: string, project: Project, publish = true) {
  // Durable like the QA jobs: after a restart a finished Tirion job is not repeated; one cut mid-way resumes.
  const out: any = await runDurable(buildCuratorWorkflow(task, nightId, project, publish), { ticket: task.key }, `${nightId}-suite-${task.key}`, `Tirion ${task.key}`);
  const output: any = out.output;
  return { ticket: task.ticket, key: task.key, omegaRun: out.id, ...(output?.content ?? { status: "error", kind: task.kind, reason: output?.error ?? out.status }) };
}
