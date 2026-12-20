// Usage: pnpm alfred:night [target] — Alfred's nightly QA run: tests every Jira ticket in "Ready for QA" against its PR.
// Each ticket runs as its own Omega workflow (checkpointed); the night summary goes to runs/night-<ts>/night.json.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { findPr } from "./integrations/github.js";
import * as jira from "./integrations/jira.js";
import { loadTarget } from "./qa/runner.js";
import { runJob } from "./workflow.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const target = process.argv[2] ?? "flexfit";
const targetDir = join("qa/targets", target);
const { project, scenarios } = loadTarget(targetDir);
if (!project.github) throw new Error(`${targetDir}/project.yaml needs a github: owner/repo`);

const nightId = `night-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const nightDir = resolve("runs", nightId);
mkdirSync(nightDir, { recursive: true });
const started = new Date().toISOString();

const keys = await jira.readyForQa();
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

const night = { id: nightId, target, started, finished: new Date().toISOString(), laps };
writeFileSync(join(nightDir, "night.json"), JSON.stringify(night, null, 2));
console.log(`\n🏁 Night summary: ${join(nightDir, "night.json")}`);
