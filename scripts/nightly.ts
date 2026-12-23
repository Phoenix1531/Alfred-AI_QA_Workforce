// Usage: pnpm alfred:nightly [--now] — one tick of Alfred's nightly schedule, run every 10 minutes by systemd (cron).
// Omega's schedule planner (runDueOmegaDurableTaskSchedules, as in Omega's nightly scheduled-agent recipe) decides
// whether tonight's run is due; each night is one epoch, queued once however often the tick fires. The tick then runs
// the queued night (src/night.ts, staying on duty for `metadata.hours`). An unfinished night (power cut, killed
// process) is always continued first, so a restart never starts over. --now forces a run immediately.
// nightly.schedule.json is the schedule's only memory: `lastRunAt` moves to the due time of the night that finished.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDueOmegaDurableTaskSchedules, type OmegaDurableTaskSchedule } from "@future-agi/omega-core";

const SCHEDULE = "nightly.schedule.json";
const QUEUE = ".omega/nightly-queue.json";
const LOCK = ".omega/nightly.lock";
type Queued = { key: string; epoch: string; dueAt: string; status: "queued" | "done" };
const readJson = (f: string, fallback: any) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : fallback);
const stamp = (m: string) => console.log(`${new Date().toISOString()}  ${m}`);

// One night at a time: the tick exits while any night is still running.
const lock = readJson(LOCK, undefined);
if (lock && (() => { try { process.kill(lock.pid, 0); return true; } catch { return false; } })()) {
  stamp(`night already running (pid ${lock.pid}); nothing to do`);
  process.exit(0);
}

const nights = () =>
  existsSync("runs")
    ? readdirSync("runs").filter((d) => d.startsWith("night-") && existsSync(join("runs", d, "night.json"))).map((d) => readJson(join("runs", d, "night.json"), {}))
    : [];
// The night itself holds the lock (src/night.ts), so a night started by hand is protected too.
const runNight = (args: string[]) => spawnSync("pnpm", ["-s", "alfred:night", ...args], { stdio: "inherit" }).status;

const schedule: OmegaDurableTaskSchedule = readJson(SCHEDULE, undefined);
const queue: Queued[] = readJson(QUEUE, []);

// 1. A night that was cut off comes first.
if (nights().some((n) => !n.finished)) {
  stamp("unfinished night found: continuing it");
  runNight([]);
}

// 2. Ask Omega's planner whether tonight is due; queue it once (idempotent by schedule run key).
const receipt = await runDueOmegaDurableTaskSchedules({
  schedules: [schedule],
  force: process.argv.includes("--now"),
  queue: {
    queueDueTask: async (plan, { scheduleRunKey }) => {
      if (queue.some((q) => q.key === scheduleRunKey)) return false;
      queue.push({ key: scheduleRunKey, epoch: plan.nextEpochId, dueAt: plan.dueState.nextRunAt ?? plan.dueState.now, status: "queued" });
      writeFileSync(QUEUE, JSON.stringify(queue, null, 2));
      return true;
    },
  },
});
const [record] = receipt.records;
stamp(`Omega schedule ${schedule.scheduleId}: ${record?.dueReason ?? "?"} · queued ${receipt.counts.queued}, already queued ${receipt.counts.alreadyQueued}`);

// 3. Drain: run each queued night; when it has finished, mark it done and move lastRunAt to its due time.
for (const q of queue.filter((q) => q.status === "queued")) {
  if (!nights().some((n) => n.epoch === q.epoch && n.finished)) {
    stamp(`running night for epoch ${q.epoch}`);
    runNight(["--new", "--epoch", q.epoch, "--hours", String((schedule.metadata as any)?.hours ?? 7)]);
  }
  if (nights().some((n) => n.epoch === q.epoch && n.finished)) {
    q.status = "done";
    writeFileSync(QUEUE, JSON.stringify(queue, null, 2));
    if (!schedule.lastRunAt || q.dueAt > schedule.lastRunAt) writeFileSync(SCHEDULE, `${JSON.stringify({ ...schedule, lastRunAt: q.dueAt, lastEpochId: q.epoch }, null, 2)}\n`);
    stamp(`epoch ${q.epoch} done; next night due one day after ${q.dueAt}`);
  }
}
