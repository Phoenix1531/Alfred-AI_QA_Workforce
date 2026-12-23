// Usage: alfred nightly [--now] — one tick of Alfred's nightly schedule, run every 10 minutes by the scheduler.
// Omega's schedule planner (runDueOmegaDurableTaskSchedules, as in Omega's nightly scheduled-agent recipe) decides
// whether tonight's run is due; each night is one epoch, queued once however often the tick fires. The tick then runs
// the queued night (src/night.ts, staying on duty for `metadata.hours`). An unfinished night (power cut, killed
// process) is always continued first, so a restart never starts over. --now forces a run immediately.
// Runs in the product's .alfred folder. .omega/schedule.json is the schedule's only memory: `lastRunAt` moves to the
// due time of the night that finished. It is created from alfred.yaml's schedule: (at, hours, skipMissed).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runDueOmegaDurableTaskSchedules, type OmegaDurableTaskSchedule } from "@future-agi/omega-core";
import { readConfig } from "./config.js";
import { alfredArgs } from "./paths.js";

const SCHEDULE = ".omega/schedule.json";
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
const runNight = (args: string[]) => spawnSync(process.execPath, alfredArgs("night", ...args), { stdio: "inherit" }).status;

const config = readConfig(".");
const plan = { at: config.schedule?.at ?? "23:00", hours: config.schedule?.hours ?? 6, skipMissed: config.schedule?.skipMissed ?? true };
// First tick: start the schedule so the next night is due at `at` (local time), not right away.
if (!existsSync(SCHEDULE)) {
  const [h, m] = plan.at.split(":").map(Number);
  const slot = new Date();
  slot.setHours(h, m, 0, 0);
  if (slot.getTime() > Date.now()) slot.setDate(slot.getDate() - 1);
  mkdirSync(".omega", { recursive: true });
  writeFileSync(SCHEDULE, `${JSON.stringify({ scheduleId: "alfred-nightly", taskId: "alfred-night", cadence: "daily", lastRunAt: slot.toISOString(), epochPrefix: "alfred-night", metadata: { hours: plan.hours } }, null, 2)}\n`);
}
const stored = readJson(SCHEDULE, undefined);
const schedule: OmegaDurableTaskSchedule = { ...stored, metadata: { ...stored.metadata, hours: plan.hours } };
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
    queueDueTask: async (due, { scheduleRunKey }) => {
      if (queue.some((q) => q.key === scheduleRunKey)) return false;
      const dueAt = due.dueState.nextRunAt ?? due.dueState.now;
      // A slot missed by more than an hour (machine off, or the last night ran past it) is skipped, not run late.
      if (plan.skipMissed && Date.now() - Date.parse(dueAt) > 3_600_000 && !process.argv.includes("--now")) {
        writeFileSync(SCHEDULE, `${JSON.stringify({ ...schedule, lastRunAt: dueAt }, null, 2)}\n`);
        stamp(`missed slot ${dueAt} skipped (schedule.skipMissed); next night at ${plan.at}`);
        return false;
      }
      queue.push({ key: scheduleRunKey, epoch: due.nextEpochId, dueAt, status: "queued" });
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
