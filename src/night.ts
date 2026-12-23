// Usage: pnpm alfred:night [target] [--only KEY,KEY] [--no-suite] [--suite-pr] [--resume | --resume-only]
// Alfred's nightly QA run: tests every Jira ticket in "Ready for QA" against its PR.
// Each ticket runs as its own Omega workflow (checkpointed); night.json is saved after every ticket and Tirion job.
// --resume continues the latest unfinished night (else starts a new one); --resume-only exits if there is none
// (used at boot, so a power cut mid-night picks up where it stopped without redoing finished work).
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { curateSuite, suiteTasks } from "./curator.js";
import { findPr } from "./integrations/github.js";
import * as jira from "./integrations/jira.js";
import { deployedToQa } from "./qa/env.js";
import { loadTarget } from "./qa/runner.js";
import { postToJira, writeReports } from "./report.js";
import { runOrResumeJob } from "./workflow.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const target = process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--only") ?? "flexfit";
// Tirion's suite changes open a PR on the Alfred repo only with --suite-pr; otherwise they stay a validated local branch.
let suitePr = process.argv.includes("--suite-pr");
// Dev/rehearsal: test only some tickets, or skip the slow Tirion suite step.
const only = process.argv[process.argv.indexOf("--only") + 1]?.split(",");
let runSuite = !process.argv.includes("--no-suite");
const targetDir = join("qa/targets", target);
const { project, scenarios } = loadTarget(targetDir);
if (!project.github) throw new Error(`${targetDir}/project.yaml needs a github: owner/repo`);

// The latest night that never wrote `finished` was cut off; with --resume we carry on with it.
const unfinished = existsSync("runs")
  ? readdirSync("runs")
      .filter((d) => d.startsWith("night-") && existsSync(join("runs", d, "night.json")))
      .sort()
      .map((d) => JSON.parse(readFileSync(join("runs", d, "night.json"), "utf8")))
      .filter((n) => !n.finished && n.target === target)
      .at(-1)
  : undefined;
const resuming = (process.argv.includes("--resume") || process.argv.includes("--resume-only")) && unfinished;
if (process.argv.includes("--resume-only") && !resuming) {
  console.log("Nothing to resume.");
  process.exit(0);
}

const nightId: string = resuming ? unfinished.id : `night-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const nightDir = resolve("runs", nightId);
mkdirSync(nightDir, { recursive: true });
const started: string = resuming ? unfinished.started : new Date().toISOString();
const resumes: string[] = resuming ? [...(unfinished.resumes ?? []), new Date().toISOString()] : [];
// A resumed night keeps the options it started with (a boot-time resume has no flags of its own).
if (resuming && unfinished.options) ({ suite: runSuite, suitePr } = unfinished.options);
const options = { suite: runSuite, suitePr };
const laps: any[] = resuming ? unfinished.laps : [];
const suite: any[] = resuming ? (unfinished.suite ?? []) : [];
// The ticket list is fixed at the start: a resumed night finishes the same tickets even if Jira moved some meanwhile.
const keys: string[] = resuming ? unfinished.keys : (await jira.readyForQa()).filter((k) => !process.argv.includes("--only") || only.includes(k));
const save = (extra: object = {}) =>
  writeFileSync(join(nightDir, "night.json"), JSON.stringify({ id: nightId, target, started, keys, options, resumes, laps, suite, ...extra }, null, 2));
save();

const done = new Set(laps.map((l) => l.ticket));
console.log(
  resuming
    ? `↻ Resuming Alfred nightly QA run ${nightId}: ${done.size}/${keys.length} ticket(s) already done`
    : `🌙 Alfred nightly QA run ${nightId}: ${keys.length} ticket(s) in Ready for QA`,
);
execSync("git fetch --quiet origin", { cwd: project.repo });

for (const key of keys.filter((k) => !done.has(k))) {
  const t0 = Date.now();
  const ticket = await jira.getTicket(key);
  const pr = findPr(project.github, key, ticket.links);
  console.log(`\n🏎️  ${key} ${ticket.summary}\n    PR: ${pr?.url ?? "none"}`);

  if (!pr) {
    await jira.comment(key, "Alfred nightly QA run: BLOCKED — no linked pull request found. Link the PR on the ticket (or put the ticket key in the PR title/branch).");
    laps.push({ ticket: key, summary: ticket.summary, url: ticket.url, outcome: "no-pr", bugs: [], comparison: [], ms: Date.now() - t0 });
    save();
    continue;
  }

  if (project.envs) {
    const head = execSync(`git rev-parse origin/${pr.headRefName}`, { cwd: project.repo, encoding: "utf8" }).trim();
    const qa = await deployedToQa(project, head);
    if (!qa.ok) {
      await jira.comment(key, `Alfred nightly QA run: NOT TESTED — PR #${pr.number} (${head.slice(0, 7)}) is not deployed to QA yet (QA runs ${qa.deployed.slice(0, 7)}). Ticket stays in Ready for QA.`);
      laps.push({ ticket: key, summary: ticket.summary, url: ticket.url, pr: { number: pr.number, url: pr.url }, outcome: "not-deployed", bugs: [], comparison: [], ms: Date.now() - t0 });
      console.log("    → not deployed to QA");
      save();
      continue;
    }
  }

  const runDir = join(nightDir, key);
  mkdirSync(runDir, { recursive: true });
  let lap: any;
  try {
    const out: any = await runOrResumeJob(
      {
        runDir,
        targetDir,
        project,
        scenarios,
        base: `origin/${pr.baseRefName}`,
        head: `origin/${pr.headRefName}`,
        ticket: `${key}: ${ticket.summary}\n\n${ticket.description}`,
        jira: { key, url: ticket.url },
        pr: { number: pr.number, url: pr.url },
      },
      `${nightId}-${key}`,
    );
    lap = { ...(out.output as any)?.content, omegaRun: out.id, status: out.status, ...(out.resumed ? { resumed: true } : {}) };
  } catch (e) {
    lap = { outcome: "error", error: (e as Error).message, bugs: [], comparison: [] };
  }
  laps.push({ ticket: key, summary: ticket.summary, url: ticket.url, pr: { number: pr.number, url: pr.url }, ...lap, ms: Date.now() - t0 });
  console.log(`    → ${lap.outcome}${lap.bugs?.length ? `, bugs: ${lap.bugs.map((b: any) => b.key).join(", ")}` : ""}`);
  save();
}

// Pit stop: Tirion adds scenarios for acceptance criteria that passed tickets left uncovered.
const curated = new Set(suite.map((s) => s.key ?? s.ticket));
for (const task of runSuite ? suiteTasks(laps, nightDir).filter((t) => !curated.has(t.key)) : []) {
  console.log(`\n🔧 Tirion: ${task.kind === "bug" ? `reproduction for bug ${task.key}` : `coverage for ${task.ticket}`}`);
  const result = await curateSuite(task, nightId, project, suitePr);
  console.log(`    → ${result.status}${result.scenarios?.length ? `: ${result.scenarios.join(", ")}` : ""}${result.reason ? ` (${result.reason})` : ""}`);
  suite.push(result);
  save();
}

const night = { id: nightId, target, started, finished: new Date().toISOString(), keys, options, resumes, laps, suite };
writeFileSync(join(nightDir, "night.json"), JSON.stringify(night, null, 2));
const reports = writeReports(night, nightDir);
console.log(`\n🏁 Race report: ${reports.f1}\n🎩 Morning briefing: ${reports.alfred}`);
try {
  const posted = await postToJira(night, nightDir);
  writeFileSync(join(nightDir, "night.json"), JSON.stringify({ ...night, jiraReport: posted }, null, 2));
  console.log(`📋 Jira report: ${posted.key} ${posted.url}`);
} catch (e) {
  console.error(`Jira report not posted: ${(e as Error).message}`); // the HTML reports are already on disk
}
