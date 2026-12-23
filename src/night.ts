// Usage: pnpm alfred:night [target] [--only KEY,KEY] [--no-suite] [--suite-pr] — Alfred's nightly QA run: tests every Jira ticket in "Ready for QA" against its PR.
// Each ticket runs as its own Omega workflow (checkpointed); the night summary goes to runs/night-<ts>/night.json.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { curateSuite, suiteTasks } from "./curator.js";
import { findPr } from "./integrations/github.js";
import * as jira from "./integrations/jira.js";
import { deployedToQa } from "./qa/env.js";
import { loadTarget } from "./qa/runner.js";
import { postToJira, writeReports } from "./report.js";
import { runJob } from "./workflow.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const target = process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--only") ?? "flexfit";
// Tirion's suite changes open a PR on the Alfred repo only with --suite-pr; otherwise they stay a validated local branch.
const suitePr = process.argv.includes("--suite-pr");
// Dev/rehearsal: test only some tickets, or skip the slow Tirion suite step.
const only = process.argv[process.argv.indexOf("--only") + 1]?.split(",");
const runSuite = !process.argv.includes("--no-suite");
const targetDir = join("qa/targets", target);
const { project, scenarios } = loadTarget(targetDir);
if (!project.github) throw new Error(`${targetDir}/project.yaml needs a github: owner/repo`);

const nightId = `night-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const nightDir = resolve("runs", nightId);
mkdirSync(nightDir, { recursive: true });
const started = new Date().toISOString();

const keys = (await jira.readyForQa()).filter((k) => !process.argv.includes("--only") || only.includes(k));
console.log(`🌙 Alfred nightly QA run ${nightId}: ${keys.length} ticket(s) in Ready for QA`);
execSync("git fetch --quiet origin", { cwd: project.repo });

const laps = [];
for (const key of keys) {
  const t0 = Date.now();
  const ticket = await jira.getTicket(key);
  const pr = findPr(project.github, key, ticket.links);
  console.log(`\n🏎️  ${key} ${ticket.summary}\n    PR: ${pr?.url ?? "none"}`);

  if (!pr) {
    await jira.comment(key, "Alfred nightly QA run: BLOCKED — no linked pull request found. Link the PR on the ticket (or put the ticket key in the PR title/branch).");
    laps.push({ ticket: key, summary: ticket.summary, url: ticket.url, outcome: "no-pr", bugs: [], comparison: [], ms: Date.now() - t0 });
    continue;
  }

  if (project.envs) {
    const head = execSync(`git rev-parse origin/${pr.headRefName}`, { cwd: project.repo, encoding: "utf8" }).trim();
    const qa = await deployedToQa(project, head);
    if (!qa.ok) {
      await jira.comment(key, `Alfred nightly QA run: NOT TESTED — PR #${pr.number} (${head.slice(0, 7)}) is not deployed to QA yet (QA runs ${qa.deployed.slice(0, 7)}). Ticket stays in Ready for QA.`);
      laps.push({ ticket: key, summary: ticket.summary, url: ticket.url, pr: { number: pr.number, url: pr.url }, outcome: "not-deployed", bugs: [], comparison: [], ms: Date.now() - t0 });
      console.log("    → not deployed to QA");
      continue;
    }
  }

  const runDir = join(nightDir, key);
  mkdirSync(runDir, { recursive: true });
  let lap: any;
  try {
    const out = await runJob(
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
    lap = { ...(out.output as any)?.content, omegaRun: out.id, status: out.status };
  } catch (e) {
    lap = { outcome: "error", error: (e as Error).message, bugs: [], comparison: [] };
  }
  laps.push({ ticket: key, summary: ticket.summary, url: ticket.url, pr: { number: pr.number, url: pr.url }, ...lap, ms: Date.now() - t0 });
  console.log(`    → ${lap.outcome}${lap.bugs?.length ? `, bugs: ${lap.bugs.map((b: any) => b.key).join(", ")}` : ""}`);
}

// Pit stop: Tirion adds scenarios for acceptance criteria that passed tickets left uncovered.
const suite = [];
for (const task of runSuite ? suiteTasks(laps, nightDir) : []) {
  console.log(`\n🔧 Tirion: new scenarios for ${task.ticket}`);
  const result = await curateSuite(task, nightId, project, suitePr);
  console.log(`    → ${result.status}${result.scenarios?.length ? `: ${result.scenarios.join(", ")}` : ""}${result.reason ? ` (${result.reason})` : ""}`);
  suite.push(result);
}

const night = { id: nightId, target, started, finished: new Date().toISOString(), laps, suite };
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
