// The run log: one timestamped, human-readable line per event, printed and appended to runs/<night>/run.log.
// Every Omega workflow step reports through `stepLogHooks`, so the log shows exactly where a night was when it stopped.
import { appendFileSync } from "node:fs";
import { join } from "node:path";

let file: string | undefined;

export function openLog(nightDir: string) {
  file = join(nightDir, "run.log");
}

export function log(message: string) {
  const line = `${new Date().toISOString()}  ${message}`;
  console.log(line);
  if (file) appendFileSync(file, `${line}\n`);
}

/** Omega step hooks that log each step's start and end (with duration) under a prefix such as the ticket key. */
export function stepLogHooks(prefix: string) {
  const started = new Map<string, number>();
  const id = (ctx: any) => String(ctx?.nodeId ?? ctx?.node?.id ?? "step");
  return {
    beforeNode: (ctx: any) => {
      if (["input", "final"].includes(id(ctx))) return;
      started.set(id(ctx), Date.now());
      log(`${prefix} · ${id(ctx)} started`);
    },
    afterNode: (ctx: any, outcome: any) => {
      if (["input", "final"].includes(id(ctx))) return;
      const secs = ((Date.now() - (started.get(id(ctx)) ?? Date.now())) / 1000).toFixed(1);
      const failed = outcome?.status === "failed" || outcome?.error;
      log(`${prefix} · ${id(ctx)} ${failed ? `FAILED (${String(outcome?.error?.message ?? outcome?.error ?? "").slice(0, 160)})` : "done"} in ${secs}s`);
    },
  };
}
