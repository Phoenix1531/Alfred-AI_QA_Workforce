// Usage: pnpm seed:demo [--reset] — creates the demo Jira tickets + GitHub PRs from qa/targets/flexfit/demo-tickets.yaml.
// Safe to rerun: tickets are found by their alfred-demo-<slug> label, PRs by branch.
// --reset: also closes (Done, not deleted) every open bug Alfred filed, so the next night files them fresh.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { addRemoteLink, browseUrl, createIssue, getTicket, project, search, transition } from "../src/integrations/jira.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const repo = parse(readFileSync("qa/targets/flexfit/project.yaml", "utf8")).github as string;
const tickets: any[] = parse(readFileSync("qa/targets/flexfit/demo-tickets.yaml", "utf8"));
const gh = (...args: string[]) => execFileSync("gh", args, { encoding: "utf8" }).trim();

if (process.argv.includes("--reset")) {
  for (const key of await search(`project = ${project()} AND labels = "alfred" AND statusCategory != Done`, 50)) {
    await transition(key, "Done");
    console.log(`${key}  closed (reset)`);
  }
}

for (const t of tickets) {
  const label = `alfred-demo-${t.slug}`;
  const key =
    (await search(`project = ${project()} AND labels = "${label}"`, 1))[0] ??
    (await createIssue({ type: t.type, summary: t.summary, description: t.description, labels: [label] }));

  let prUrl = "";
  if (t.branch) {
    const open = JSON.parse(gh("pr", "list", "--repo", repo, "--head", t.branch, "--state", "open", "--json", "url"));
    prUrl = open[0]?.url ?? gh("pr", "create", "--repo", repo, "--base", t.base ?? "main", "--head", t.branch,
      "--title", `${key}: ${t.pr_title}`, "--body", `Jira: ${browseUrl(key)}`);
    await addRemoteLink(key, prUrl, `PR: ${t.pr_title}`);
  }
  // `ready: false` tickets wait In Progress (deployed to QA) until a developer moves them to Ready for QA during the night.
  const want = t.ready === false ? "In Progress" : "Ready for QA";
  if ((await getTicket(key)).status !== want) await transition(key, want);
  console.log(`${key}  ${want.padEnd(12)}  ${t.summary}  ${prUrl || "(no PR)"}`);
}
