// Usage: pnpm qa <target> [scenario ids...]  — runs scenarios and writes runs/<id>/results.json
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadTarget, runScenario } from "./runner.js";

const [target = "flexfit", ...ids] = process.argv.slice(2);
const { project, scenarios } = loadTarget(join("qa/targets", target));
const selected = ids.length ? scenarios.filter((s) => ids.includes(s.id)) : scenarios;
const missing = ids.filter((id) => !scenarios.some((s) => s.id === id));
if (missing.length) throw new Error(`Unknown scenario ids: ${missing.join(", ")}`);

const outDir = join("runs", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(outDir, { recursive: true });

const results = [];
for (const s of selected) {
  const r = await runScenario(project, s, outDir);
  results.push(r);
  console.log(`${r.status.padEnd(8)} ${r.id}  ${r.failure ? `— step ${r.failure.step}: ${r.failure.message}` : ""}`);
}
writeFileSync(join(outDir, "results.json"), JSON.stringify(results, null, 2));
console.log(`\nEvidence: ${outDir}`);
process.exitCode = results.every((r) => r.status === "PASS") ? 0 : 1;
