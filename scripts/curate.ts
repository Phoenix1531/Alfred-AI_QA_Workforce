// Usage: pnpm alfred:curate [runs/night-<ts>] [--only KEY,KEY] — runs only Tirion's suite step for a finished night
// (dev and rehearsal: the full night already does this at the end). Validated scenarios stay on local branches.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { curateSuite, suiteTasks } from "../src/curator.js";
import { loadTarget } from "../src/qa/runner.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const nightDir =
  process.argv.slice(2).find((a, i, all) => !a.startsWith("--") && all[i - 1] !== "--only") ??
  join("runs", readdirSync("runs").filter((d) => d.startsWith("night-") && existsSync(join("runs", d, "night.json"))).sort().at(-1)!);
const night = JSON.parse(readFileSync(join(nightDir, "night.json"), "utf8"));
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : undefined;
const { project } = loadTarget(join("qa/targets", night.target));
for (const task of suiteTasks(night.laps, nightDir).filter((t) => !only || only.includes(t.key))) {
  console.log(`🔧 Tirion: ${task.kind === "bug" ? `reproduction for bug ${task.key}` : `coverage for ${task.ticket}`}`);
  const r = await curateSuite(task, night.id, project, false);
  console.log(`    → ${r.status}${r.scenarios?.length ? `: ${r.scenarios.join(", ")}` : ""}${r.reason ? ` (${r.reason})` : ""}`);
}
