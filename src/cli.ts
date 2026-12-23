// Usage: pnpm alfred <target> --head <ref> [--base main] --ticket <file>
// Dev entry point: one local QA job, no Jira writes. The nightly entry point is src/night.ts.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadTarget } from "./qa/runner.js";
import { runJob } from "./workflow.js";

if (existsSync(".env")) process.loadEnvFile(".env");

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { head: { type: "string" }, base: { type: "string", default: "main" }, ticket: { type: "string" } },
});
const target = positionals[0] ?? "flexfit";
if (!values.head || !values.ticket) throw new Error("Usage: pnpm alfred <target> --head <ref> [--base main] --ticket <file>");

// Both come from the command line, so keep them inside qa/targets/<target>/.
if (!/^[\w-]+$/.test(target)) throw new Error(`Invalid target name: "${target}"`);
const targetDir = join("qa/targets", target);
const ticketPath = resolve(targetDir, values.ticket);
if (relative(resolve(targetDir), ticketPath).startsWith("..")) throw new Error(`Ticket file must be inside ${targetDir}`);
const { project, scenarios } = loadTarget(targetDir);
const runId = new Date().toISOString().replace(/[:.]/g, "-");
const runDir = resolve("runs", runId);
mkdirSync(runDir, { recursive: true });

console.log(`Alfred QA job ${runId}: ${values.base} → ${values.head} (takes a few minutes)`);
const out = await runJob(
  { runDir, targetDir, project, scenarios, base: values.base!, head: values.head, ticket: readFileSync(ticketPath, "utf8") },
  runId,
);

console.log(`\nOmega run ${out.id}: ${out.status}`);
for (const c of (out.output as any)?.content?.comparison ?? []) {
  console.log(`${c.verdict.padEnd(12)} base=${c.base.padEnd(7)} head=${c.head.padEnd(7)} ${c.id}${c.failure ? ` — ${c.failure.message}` : ""}`);
}
console.log(`Run folder: ${runDir}`);
console.log(`Inspect:    omega workflow get ${out.id} --run-store .omega/workflow-runs.json`);
process.exitCode = out.status === "succeeded" ? 0 : 1;
