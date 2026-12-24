// The morning report, in two themes, each a single self-contained HTML file next to night.json:
// report-f1.html (FIA-style classification and stewards' decisions) and report-alfred.html (the butler's briefing).
// It is then sent wherever alfred.yaml's notify: list says (the tracker, Slack, Teams).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { platform } from "./adapters/index.js";
import type { Project } from "./config.js";
import { renderAlfred } from "./report/alfred.js";
import { renderF1 } from "./report/f1.js";
import { buildModel } from "./report/model.js";

export function writeReports(night: any, nightDir: string) {
  const model = buildModel(night, nightDir);
  const files = { f1: join(nightDir, "report-f1.html"), alfred: join(nightDir, "report-alfred.html") };
  writeFileSync(files.f1, renderF1(model));
  writeFileSync(files.alfred, renderAlfred(model));
  return files;
}

/** Sends the night's report to every notifier; one failing does not stop the others. */
export async function notify(project: Project, night: any, nightDir: string) {
  const model = buildModel(night, nightDir);
  const out: { name: string; key?: string; url?: string; error?: string }[] = [];
  for (const n of platform(project).notifiers) {
    try {
      const r = await n.nightReport(model, nightDir, project.config.reportUrl);
      if (r) out.push({ name: n.name, ...r });
    } catch (e) {
      out.push({ name: n.name, error: (e as Error).message });
    }
  }
  return out;
}
