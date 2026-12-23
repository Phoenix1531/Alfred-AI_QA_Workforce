// Usage: pnpm alfred:night [target] [--hours N] [--poll-min 10] [--only KEY,KEY] [--no-suite] [--suite-pr] [--new | --resume-only]
// Alfred's nightly QA run: tests every Jira ticket in "Ready for QA" against its PR, then Tirion grows the suite.
// With --hours N it stays on duty for N hours from the start: every --poll-min minutes it checks Jira for tickets
// that newly turned "Ready for QA" (an urgent fix late at night) and tests them too.
// Crash-safe: night.json is saved after every ticket and Tirion job, and each Omega workflow is checkpointed after
// every step. Starting again (plainly, after a kill or a power cut) continues the unfinished night; --new starts a
// fresh one; --resume-only exits when there is nothing to continue (used at boot).
// Every step is logged with a timestamp to runs/<night>/run.log.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { curateSuite, suiteTasks } from "./curator.js";
import { findPr } from "./integrations/github.js";
import * as jira from "./integrations/jira.js";
import { log, openLog } from "./log.js";
import { deployedToQa } from "./qa/env.js";
import { loadTarget } from "./qa/runner.js";
import { postToJira, writeReports } from "./report.js";
import { runOrResumeJob } from "./workflow.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const opt = (name: string) => (flag(name) ? argv[argv.indexOf(name) + 1] : undefined);
const VALUED = ["--only", "--hours", "--poll-min", "--epoch"];
const target = argv.find((a, i) => !a.startsWith("--") && !VALUED.includes(argv[i - 1])) ?? "flexfit";
const targetDir = join("qa/targets", target);
const { project, scenarios } = loadTarget(targetDir);
if (!project.github) throw new Error(`${targetDir}/project.yaml needs a github: owner/repo`);

// The latest night that never wrote `finished` was cut off; a plain start continues it.
const unfinished = existsSync("runs")
  ? readdirSync("runs")
      .filter((d) => d.startsWith("night-") && existsSync(join("runs", d, "night.json")))
      .sort()
      .map((d) => JSON.parse(readFileSync(join("runs", d, "night.json"), "utf8")))
      .filter((night) => !night.finished && night.target === target)
      .at(-1)
  : undefined;
// One night at a time, however it was started (by hand or by the schedule tick): a live lock holder wins.
const LOCK = ".omega/nightly.lock";
const holder = existsSync(LOCK) ? JSON.parse(readFileSync(LOCK, "utf8") || "{}") : {};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
if (holder.pid && holder.pid !== process.pid && alive(holder.pid)) {
  console.log(`A night is already running (pid ${holder.pid}); not starting another.`);
  process.exit(0);
}
mkdirSync(".omega", { recursive: true });
writeFileSync(LOCK, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
process.on("exit", () => {
  if (JSON.parse(readFileSync(LOCK, "utf8") || "{}").pid === process.pid) writeFileSync(LOCK, "{}");
});

const resuming = !!unfinished && !flag("--new");
if (flag("--resume-only") && !resuming) {
  console.log("Nothing to resume.");
  process.exit(0);
}

const now = () => new Date().toISOString();
const nightId: string = resuming ? unfinished.id : `night-${now().replace(/[:.]/g, "-")}`;
const nightDir = resolve("runs", nightId);
mkdirSync(nightDir, { recursive: true });
openLog(nightDir);

// A resumed night keeps everything it started with: options, ticket list, duty window, progress.
const n: any = resuming
  ? { ...unfinished, resumes: [...(unfinished.resumes ?? []), now()] }
  : {
      id: nightId,
      target,
      epoch: opt("--epoch"), // set by the Omega nightly scheduler (scripts/nightly.ts)
      started: now(),
      options: {
        suite: !flag("--no-suite"),
        suitePr: flag("--suite-pr"),
        pollMin: Number(opt("--poll-min") ?? 10),
        only: opt("--only")?.split(","),
        tirionMax: process.env.ALFRED_TIRION_MAX ? Number(process.env.ALFRED_TIRION_MAX) : undefined,
      },
      dutyUntil: flag("--hours") ? new Date(Date.now() + Number(opt("--hours")) * 3_600_000).toISOString() : undefined,
      keys: [] as string[],
      resumes: [] as string[],
      laps: [] as any[],
      suite: [] as any[],
      issues: [] as any[], // what went wrong with Alfred itself (shown at the end of the report)
    };
n.issues ??= [];
n.options ??= { suite: true, suitePr: false, pollMin: 10 };
const save = () => writeFileSync(join(nightDir, "night.json"), JSON.stringify(n, null, 2));
const issue = (kind: string, message: string, key?: string) => {
  n.issues.push({ at: now(), kind, key, message });
  log(`⚠ ${key ? `${key} · ` : ""}${message}`);
};

if (resuming) {
  issue("interrupted", `The run was interrupted and restarted; continuing from the last saved step (${n.laps.length}/${n.keys.length} tickets were already done).`);
} else {
  log(`🌙 Alfred nightly QA run ${nightId} started${n.epoch ? ` (Omega schedule epoch ${n.epoch})` : ""}${n.dutyUntil ? `; on duty until ${n.dutyUntil}` : ""}`);
}
save();

async function readyTickets(): Promise<string[]> {
  try {
    return (await jira.readyForQa()).filter((k) => !n.options.only || n.options.only.includes(k));
  } catch (e) {
    issue("jira", `Could not read Jira: ${(e as Error).message.slice(0, 200)}. Will try again at the next check.`);
    return [];
  }
}

async function testTicket(key: string) {
  const t0 = Date.now();
  const ticket = await jira.getTicket(key);
  const pr = findPr(project.github!, key, ticket.links);
  log(`🏎️  ${key} "${ticket.summary}" · PR ${pr ? `#${pr.number} ${pr.url}` : "none"}`);
  const base = { ticket: key, summary: ticket.summary, url: ticket.url, ...(pr ? { pr: { number: pr.number, url: pr.url } } : {}) };

  if (!pr) {
    await jira.comment(key, "Alfred nightly QA run: BLOCKED — no linked pull request found. Link the PR on the ticket (or put the ticket key in the PR title/branch).");
    log(`${key} · not tested: no linked pull request (commented on the ticket)`);
    return { ...base, outcome: "no-pr", bugs: [], comparison: [], ms: Date.now() - t0 };
  }
  if (project.envs) {
    const head = execSync(`git rev-parse origin/${pr.headRefName}`, { cwd: project.repo, encoding: "utf8" }).trim();
    const qa = await deployedToQa(project, head);
    if (!qa.ok) {
      await jira.comment(key, `Alfred nightly QA run: NOT TESTED — PR #${pr.number} (${head.slice(0, 7)}) is not deployed to QA yet (QA runs ${qa.deployed.slice(0, 7)}). Ticket stays in Ready for QA.`);
      log(`${key} · not tested: PR #${pr.number} ${head.slice(0, 7)} is not deployed to QA (QA runs ${qa.deployed.slice(0, 7)})`);
      return { ...base, outcome: "not-deployed", bugs: [], comparison: [], ms: Date.now() - t0 };
    }
  }
  const runDir = join(nightDir, key);
  mkdirSync(runDir, { recursive: true });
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
    const lap = { ...base, ...(out.output as any)?.content, omegaRun: out.id, status: out.status, ...(out.resumed ? { resumed: true } : {}), ms: Date.now() - t0 };
    if (!lap.outcome) throw new Error(`Omega run ${out.id} ended ${out.status} without a result`);
    const move = lap.outcome === "passed" ? "→ Done" : lap.outcome === "failed" ? "→ In Progress" : "left in Ready for QA";
    log(`${key} · ${lap.outcome.toUpperCase()}${lap.bugs?.length ? ` · bugs ${lap.bugs.map((b: any) => b.key).join(", ")}` : ""} · ticket ${move}`);
    return lap;
  } catch (e) {
    issue("error", `Testing failed with an error, ticket left in Ready for QA: ${(e as Error).message.slice(0, 300)}`, key);
    return { ...base, outcome: "error", error: (e as Error).message, bugs: [], comparison: [], ms: Date.now() - t0 };
  }
}

async function testPending() {
  const done = new Set(n.laps.map((l: any) => l.ticket));
  for (const key of n.keys.filter((k: string) => !done.has(k))) {
    n.laps.push(await testTicket(key));
    save();
  }
}

// Checks Jira for tickets that newly turned Ready for QA; returns how many were added.
let lastCheck = Date.now();
async function checkJira() {
  lastCheck = Date.now();
  execSync("git fetch --quiet origin", { cwd: project.repo });
  const fresh = (await readyTickets()).filter((k) => !n.keys.includes(k));
  log(fresh.length ? `📬 New in Ready for QA: ${fresh.join(", ")}` : "No new tickets in Ready for QA");
  n.keys.push(...fresh);
  save();
  return fresh.length;
}
const pollMs = () => n.options.pollMin * 60_000;

async function curate() {
  if (!n.options.suite) return;
  const curated = new Set(n.suite.map((s: any) => s.key ?? s.ticket));
  for (const task of suiteTasks(n.laps, nightDir).filter((t) => !curated.has(t.key))) {
    if (n.options.tirionMax !== undefined && n.suite.length >= n.options.tirionMax) return;
    // A Tirion job takes 10–25 minutes: none starts in the last 25 minutes of duty, so the night ends on time.
    if (n.dutyUntil && Date.parse(n.dutyUntil) - Date.now() < 25 * 60_000) {
      if (!n.suiteCutoffLogged) log(`🔧 Tirion · no new jobs in the last 25 minutes of duty; left for tomorrow: ${suiteTasks(n.laps, nightDir).filter((t) => !curated.has(t.key)).map((t) => t.key).join(", ")}`);
      n.suiteCutoffLogged = true;
      return;
    }
    // New tickets come before suite work: a developer waiting on an urgent fix should not wait behind Tirion.
    if (n.dutyUntil && Date.now() - lastCheck >= pollMs() && (await checkJira())) await testPending();
    log(`🔧 Tirion · ${task.kind === "bug" ? `bug reproduction for ${task.key}` : `coverage for ${task.ticket}`}`);
    let r: any;
    try {
      r = await curateSuite(task, nightId, project, n.options.suitePr);
    } catch (e) {
      r = { ticket: task.ticket, key: task.key, kind: task.kind, status: "error", reason: (e as Error).message.slice(0, 300) };
    }
    if (r.status === "validated" || r.status === "published") log(`Tirion ${task.key} · ${r.status}: ${r.scenarios.join(", ")}${r.pr ? ` · ${r.pr}` : ""}`);
    else issue("tirion", `Tirion's ${task.kind === "bug" ? "bug reproduction" : "coverage"} job was not kept (${r.status}): ${r.reason ?? "no reason given"}`, task.key);
    n.suite.push(r);
    save();
  }
}

execSync("git fetch --quiet origin", { cwd: project.repo });
if (!resuming) {
  n.keys = await readyTickets();
  log(`📋 ${n.keys.length} ticket(s) in Ready for QA: ${n.keys.join(", ") || "none"}`);
  save();
}

// The night: test what is waiting, let Tirion grow the suite, then stay on duty for late tickets until dutyUntil.
for (;;) {
  await testPending();
  await curate();
  if (!n.dutyUntil) break;
  const left = Date.parse(n.dutyUntil) - Date.now();
  if (left <= 0) {
    // Last look before going off duty, so a ticket moved during the final Tirion job is not missed.
    if (await checkJira()) continue;
    break;
  }
  const wait = Math.max(0, Math.min(pollMs() - (Date.now() - lastCheck), left));
  log(`🕯 On duty until ${n.dutyUntil.slice(11, 16)} UTC · next check for new Ready for QA tickets at ${new Date(Date.now() + wait).toISOString().slice(11, 16)} UTC`);
  await new Promise((r) => setTimeout(r, wait));
  await checkJira();
}

n.finished = now();
save();
const reports = writeReports(n, nightDir);
log(`🏁 Night finished · reports ${reports.alfred} and ${reports.f1}`);
try {
  n.jiraReport = await postToJira(n, nightDir);
  log(`📋 Night report posted to Jira: ${n.jiraReport.key} ${n.jiraReport.url}`);
} catch (e) {
  issue("jira", `The night report could not be posted to Jira: ${(e as Error).message.slice(0, 200)}`);
}
save();
writeReports(n, nightDir); // again, so the HTML carries the Jira link and any posting problem
