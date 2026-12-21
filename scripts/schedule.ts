// Usage: pnpm alfred:schedule [HH:MM] [--now] — keeps Alfred on duty: starts the nightly QA run every day at HH:MM
// (default 23:00, local time). --now also runs one immediately. Stop with Ctrl-C.
// shortcut: a plain long-running process instead of an Omega cron, which needs Alfred packaged as an Omega Studio
// project (`omega serve` + `omega deploy cron create`); move to that once Alfred is a Studio project.
import { spawn } from "node:child_process";

const at = process.argv.slice(2).find((a) => /^\d{1,2}:\d{2}$/.test(a)) ?? "23:00";
const [hh, mm] = at.split(":").map(Number);

function msUntilNext() {
  const next = new Date();
  next.setHours(hh, mm, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return next.getTime() - Date.now();
}

function runNight(): Promise<void> {
  console.log(`\n[${new Date().toLocaleString()}] 🌙 starting the Alfred nightly QA run`);
  return new Promise((done) => spawn("pnpm", ["-s", "alfred:night"], { stdio: "inherit" }).on("exit", () => done()));
}

async function loop() {
  for (;;) {
    const wait = msUntilNext();
    console.log(`Alfred is on duty. Next nightly QA run at ${at} (in ${Math.round(wait / 60000)} min).`);
    await new Promise((r) => setTimeout(r, wait));
    await runNight();
  }
}

if (process.argv.includes("--now")) await runNight();
await loop();
