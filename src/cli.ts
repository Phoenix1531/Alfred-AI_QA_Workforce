// alfred <command> — run inside a repo that has a .alfred/ folder (or pass --dir path/to/.alfred).
//   init                     set Alfred up in this repo (writes .alfred/alfred.yaml)
//   doctor                   check every connection alfred.yaml names (read-only)
//   map                      generate .alfred/product-map.yaml from the code and the running app
//   onboard                  write and validate the first test scenarios from the product map
//   qa [ids…]                run scenarios (--url to pick the env, default envs.base; --ref to build one locally)
//   test KEY                 test one ticket end to end (files bugs, moves the ticket), like one lap of a night
//   test --head REF          test a local branch against --base (default the base branch), no tracker writes
//   night [--hours N]        the nightly run (see night.ts for flags)
//   nightly [--now]          one tick of the nightly schedule (what the scheduler runs every 10 minutes)
//   report [night] [--send]  rebuild a night's report (default: the latest), --send posts it again
//   curate [night]           only Tirion's suite work for a finished night
//   schedule install|uninstall
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { findAlfredDir, loadProject } from "./config.js";

const argv = process.argv.slice(2);
const command = argv.shift() ?? "help";
const flag = (name: string) => argv.includes(name);
const opt = (name: string) => (flag(name) ? argv.splice(argv.indexOf(name), 2)[1] : undefined);
const dirArg = opt("--dir");

const usage = readFileSync(new URL(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).slice(0, 14).map((l) => l.slice(3)).join("\n");

if (command === "init") {
  const { init } = await import("./commands/init.js");
  await init(resolve(dirArg ?? "."), argv);
  process.exit(0);
}
if (!["doctor", "map", "onboard", "qa", "test", "night", "nightly", "report", "curate", "schedule"].includes(command)) {
  console.log(usage);
  process.exit(command === "help" || command === "--help" ? 0 : 1);
}

// Everything else runs inside the .alfred folder: its .env, runs/ and .omega/ (checkpoints, schedule state) live there.
const dir = dirArg ? resolve(dirArg) : findAlfredDir();
process.chdir(dir);
if (existsSync(".env")) process.loadEnvFile(".env");
const latestNight = () => {
  const nights = existsSync("runs") ? readdirSync("runs").filter((d) => d.startsWith("night-") && existsSync(join("runs", d, "night.json"))).sort() : [];
  if (!nights.length) throw new Error("No nights yet in .alfred/runs");
  return join("runs", nights.at(-1)!);
};

switch (command) {
  case "doctor": {
    const { doctor } = await import("./commands/doctor.js");
    process.exitCode = (await doctor(dir)) ? 0 : 1;
    break;
  }
  case "map": {
    const { generateProductMap } = await import("./commands/map.js");
    await generateProductMap(dir, argv);
    break;
  }
  case "onboard": {
    const { onboard } = await import("./commands/onboard.js");
    await onboard(dir, argv);
    break;
  }
  case "qa": {
    const { project, scenarios } = await loadProject(dir);
    const { runScenario } = await import("./qa/runner.js");
    const url = opt("--url");
    const repo = opt("--repo");
    const ref = opt("--ref");
    const ids = argv.filter((a) => !a.startsWith("--"));
    const missing = ids.filter((id) => !scenarios.some((s) => s.id === id));
    if (missing.length) throw new Error(`Unknown scenario ids: ${missing.join(", ")}`);
    const selected = ids.length ? scenarios.filter((s) => ids.includes(s.id)) : scenarios;
    const outDir = join("runs", `qa-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    mkdirSync(outDir, { recursive: true });
    const { localEnvs } = await import("./adapters/env/local.js");
    const env = ref ? await localEnvs(project).open("head", { ref, port: 3203 }) : undefined;
    const target = { ...project, baseUrl: env?.url ?? url ?? project.baseUrl, repo: env?.repo ?? repo ?? project.repo };
    const results = [];
    try {
      for (const s of selected) {
        const r = await runScenario(target, s, outDir);
        results.push(r);
        console.log(`${r.status.padEnd(8)} ${r.id}  ${r.failure ? `— step ${r.failure.step}: ${r.failure.message}` : ""}`);
      }
    } finally {
      env?.stop();
    }
    writeFileSync(join(outDir, "results.json"), JSON.stringify(results, null, 2));
    console.log(`\nEvidence: ${join(dir, outDir)}`);
    process.exitCode = results.every((r) => r.status === "PASS") ? 0 : 1;
    break;
  }
  case "test": {
    const { project, config, scenarios } = await loadProject(dir);
    const { runJob } = await import("./workflow.js");
    const { platform } = await import("./adapters/index.js");
    const { execSync } = await import("node:child_process");
    const runId = `test-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    const runDir = resolve("runs", runId);
    const head = opt("--head");
    const baseRef = opt("--base") ?? `origin/${config.app.baseBranch ?? "main"}`;
    let job;
    if (head) {
      // Local check of a branch: no tracker writes. The ticket text comes from a file inside .alfred/.
      const file = opt("--ticket-file");
      const ticketPath = file && resolve(dir, file);
      if (ticketPath && relative(dir, ticketPath).startsWith("..")) throw new Error("--ticket-file must be inside the .alfred folder");
      job = { runDir, project, scenarios, base: baseRef, head, ticketText: ticketPath ? readFileSync(ticketPath, "utf8") : `Branch ${head}` };
    } else {
      const key = argv.find((a) => !a.startsWith("--"));
      if (!key) throw new Error("Usage: alfred test <TICKET-KEY>  or  alfred test --head <ref> [--base <ref>] [--ticket-file <file>]");
      const { tracker, codeHost } = platform(project);
      const ticket = await tracker.getTicket(key);
      const change = await codeHost.findChange(ticket);
      if (!change) throw new Error(`${key}: no linked pull request found`);
      execSync("git fetch --quiet origin", { cwd: project.repo });
      job = { runDir, project, scenarios, base: `origin/${change.baseRef}`, head: `origin/${change.headRef}`, ticketText: `${key}: ${ticket.summary}\n\n${ticket.description}`, ticket: { key, url: ticket.url }, change };
    }
    mkdirSync(runDir, { recursive: true });
    console.log(`Alfred QA job ${runId}: ${job.base} → ${job.head} (takes a few minutes)`);
    const out = await runJob(job, runId);
    console.log(`\nOmega run ${out.id}: ${out.status}`);
    for (const c of (out.output as any)?.content?.comparison ?? []) {
      console.log(`${c.verdict.padEnd(12)} base=${c.base.padEnd(7)} head=${c.head.padEnd(7)} ${c.id}${c.failure ? ` — ${c.failure.message}` : ""}`);
    }
    console.log(`Run folder: ${runDir}`);
    break;
  }
  case "night":
    process.argv = [process.argv[0], "night", ...argv];
    await import("./night.js");
    break;
  case "nightly":
    process.argv = [process.argv[0], "nightly", ...argv];
    await import("./nightly.js");
    break;
  case "report": {
    const { writeReports, notify } = await import("./report.js");
    const nightDir = argv.find((a) => !a.startsWith("--")) ?? latestNight();
    const night = JSON.parse(readFileSync(join(nightDir, "night.json"), "utf8"));
    const files = writeReports(night, nightDir);
    console.log(`🏁 ${resolve(files.f1)}\n🎩 ${resolve(files.alfred)}`);
    if (flag("--send")) {
      const { project } = await loadProject(dir);
      for (const r of await notify(project, night, nightDir)) console.log(`📋 ${r.name}: ${r.error ?? `${r.key ?? ""} ${r.url ?? ""}`}`);
    }
    break;
  }
  case "curate": {
    const { project } = await loadProject(dir);
    const { curateSuite, suiteTasks } = await import("./curator.js");
    const only = opt("--only")?.split(",");
    const nightDir = argv.find((a) => !a.startsWith("--")) ?? latestNight();
    const night = JSON.parse(readFileSync(join(nightDir, "night.json"), "utf8"));
    for (const task of suiteTasks(night.laps, nightDir).filter((t) => !only || only.includes(t.key))) {
      console.log(`🔧 Tirion: ${task.kind === "bug" ? `reproduction for bug ${task.key}` : `coverage for ${task.ticket}`}`);
      const r = await curateSuite(task, night.id, project, false);
      console.log(`    → ${r.status}${r.scenarios?.length ? `: ${r.scenarios.join(", ")}` : ""}${r.reason ? ` (${r.reason})` : ""}`);
    }
    break;
  }
  case "schedule": {
    const { install, uninstall } = await import("./schedule.js");
    const { config } = await loadProject(dir);
    if (argv[0] === "uninstall") uninstall(config);
    else install(dir, config);
    break;
  }
}
