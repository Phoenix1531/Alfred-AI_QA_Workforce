// Usage: pnpm jira:check — read-only: confirms Alfred can reach the Jira project and lists Ready for QA tickets.
import { existsSync } from "node:fs";
import { getTicket, project, readyForQa, search } from "./jira.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const all = await search(`project = ${project()} ORDER BY created DESC`, 20);
console.log(`${project()}: ${all.length} issues (${all.join(", ")})`);
const ready = await readyForQa();
console.log(`Ready for QA: ${ready.length}`);
for (const key of ready) {
  const t = await getTicket(key);
  console.log(`  ${t.key}  ${t.summary}\n    links: ${t.links.join(", ") || "none"}`);
}
