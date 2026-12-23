// The morning report, in two themes, each a single self-contained HTML file next to night.json:
// report-f1.html (FIA-style classification and stewards' decisions) and report-alfred.html (the butler's briefing).
// Usage: pnpm alfred:report [runs/night-<ts>] [--jira] — defaults to the latest night; --jira also posts it to Jira.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderAlfred } from "./report/alfred.js";
import { renderF1 } from "./report/f1.js";
import { postNightReport } from "./report/jira.js";
import { buildModel } from "./report/model.js";

export function writeReports(night: any, nightDir: string) {
  const model = buildModel(night, nightDir);
  const files = { f1: join(nightDir, "report-f1.html"), alfred: join(nightDir, "report-alfred.html") };
  writeFileSync(files.f1, renderF1(model));
  writeFileSync(files.alfred, renderAlfred(model));
  return files;
}

/** Posts the night to Jira as one report issue (see report/jira.ts). */
export const postToJira = (night: any, nightDir: string) => postNightReport(buildModel(night, nightDir), nightDir);

if (import.meta.url === `file://${process.argv[1]}`) {
  const runs = "runs";
  if (existsSync(".env")) process.loadEnvFile(".env");
  const nightDir =
    process.argv.slice(2).find((a) => !a.startsWith("--")) ??
    join(runs, readdirSync(runs).filter((d) => d.startsWith("night-") && existsSync(join(runs, d, "night.json"))).sort().at(-1)!);
  const files = writeReports(JSON.parse(readFileSync(join(nightDir, "night.json"), "utf8")), nightDir);
  console.log(`🏁 ${files.f1}\n🎩 ${files.alfred}`);
  if (process.argv.includes("--jira")) {
    const night = JSON.parse(readFileSync(join(nightDir, "night.json"), "utf8"));
    const posted = await postToJira(night, nightDir);
    console.log(`📋 Jira report: ${posted.key} ${posted.url}`);
  }
}
