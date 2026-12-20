// Usage: pnpm alfred <target> --head <ref> [--base main] --ticket <file>
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createOmega, createWorkflowCheckpointer, FileWorkflowRunStore } from "@future-agi/omega-core";
import { model } from "./agents/index.js";
import { loadTarget } from "./qa/runner.js";
import { buildWorkflow } from "./workflow.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { head: { type: "string" }, base: { type: "string", default: "main" }, ticket: { type: "string" } },
});
const target = positionals[0] ?? "flexfit";
if (!values.head || !values.ticket) throw new Error("Usage: pnpm alfred <target> --head <ref> [--base main] --ticket <file>");

const targetDir = join("qa/targets", target);
const { project, scenarios } = loadTarget(targetDir);
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const runDir = resolve("runs", runId);
mkdirSync(runDir, { recursive: true });

const workflow = buildWorkflow({
  runDir,
  targetDir,
  project,
  scenarios,
  base: values.base!,
  head: values.head,
  ticket: resolve(targetDir, values.ticket),
});

const app = createOmega({ providers: [model()] } as any);
console.log(`Alfred QA job ${runId}: ${values.base} → ${values.head} (takes a few minutes)`);
const out = await app.runWorkflow(workflow, { target, base: values.base, head: values.head } as any, {
  threadId: runId,
  checkpointer: createWorkflowCheckpointer({ store: new FileWorkflowRunStore(".omega/workflow-runs.json") }),
} as any);

console.log(`\nOmega run ${out.id}: ${out.status}`);
const final: any = (out.output as any)?.content;
for (const c of final?.comparison ?? []) {
  console.log(`${c.verdict.padEnd(12)} base=${c.base.padEnd(7)} head=${c.head.padEnd(7)} ${c.id}${c.failure ? ` — ${c.failure.message}` : ""}`);
}
console.log(`Run folder: ${runDir}`);
console.log(`Inspect:    omega workflow get ${out.id} --run-store .omega/workflow-runs.json`);
process.exitCode = out.status === "succeeded" ? 0 : 1;
