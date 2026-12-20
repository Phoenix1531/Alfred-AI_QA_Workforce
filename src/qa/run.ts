// Usage: pnpm qa <target> [--ref <git ref>] [scenario ids...] — runs scenarios and writes runs/<id>/results.json.
// Without --ref it tests the project's baseUrl as is; with --ref it starts a fresh preview of that ref first.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { startPreview } from "./env.js";
import { loadTarget, runScenario } from "./runner.js";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { ref: { type: "string" } } });
const [target = "flexfit", ...ids] = positionals;
const { project, scenarios } = loadTarget(join("qa/targets", target));
const selected = ids.length ? scenarios.filter((s) => ids.includes(s.id)) : scenarios;
const missing = ids.filter((id) => !scenarios.some((s) => s.id === id));
if (missing.length) throw new Error(`Unknown scenario ids: ${missing.join(", ")}`);

const outDir = join("runs", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(outDir, { recursive: true });

const env = values.ref ? await startPreview(project, values.ref, 3203) : undefined;
const results = [];
try {
  for (const s of selected) {
    const r = await runScenario(env?.project ?? project, s, outDir);
    results.push(r);
    console.log(`${r.status.padEnd(8)} ${r.id}  ${r.failure ? `— step ${r.failure.step}: ${r.failure.message}` : ""}`);
  }
} finally {
  env?.stop();
}
writeFileSync(join(outDir, "results.json"), JSON.stringify(results, null, 2));
console.log(`\nEvidence: ${outDir}`);
process.exitCode = results.every((r) => r.status === "PASS") ? 0 : 1;
