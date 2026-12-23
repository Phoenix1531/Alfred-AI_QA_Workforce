// GitHub Issues as the tracker. States are labels: `ready` (e.g. ready-for-qa) marks a ticket for Alfred;
// a verdict swaps it for the `passed` or `failed` label. Ticket keys are "#<number>". Env: GITHUB_TOKEN (issues write).
// The PR is found from the issue's timeline (a PR that mentions or closes it), or by "#<number>" in the PR title.
// shortcut: labels only; a GitHub Projects (v2) status field needs the GraphQL API, add it when a team asks.
import type { AlfredConfig } from "../../config.js";
import type { Ticket, Tracker } from "../../ports.js";
import { reportMarkdown, reportTitle } from "../../report/text.js";
import { github } from "../code/github.js";

export function githubIssues(config: AlfredConfig["tracker"]): Tracker {
  const repo = config.repo!;
  const num = (key: string) => key.replace(/^#/, "");
  const open = async (labels: string[]) =>
    ((await github(`/repos/${repo}/issues?state=open&per_page=100&labels=${encodeURIComponent(labels.join(","))}`)) as any[]).filter((i) => !i.pull_request);

  async function create(title: string, body: string, labels: string[]) {
    const i = await github(`/repos/${repo}/issues`, { method: "POST", body: JSON.stringify({ title: title.slice(0, 250), body, labels }) });
    return { key: `#${i.number}`, url: i.html_url as string };
  }

  return {
    name: "GitHub Issues",
    readyTickets: async () => (await open([config.states.ready])).map((i) => `#${i.number}`),

    async getTicket(key): Promise<Ticket> {
      const i = await github(`/repos/${repo}/issues/${num(key)}`);
      const timeline: any[] = await github(`/repos/${repo}/issues/${num(key)}/timeline?per_page=100`);
      const prs = timeline.filter((e) => e.event === "cross-referenced" && e.source?.issue?.pull_request).map((e) => e.source.issue.html_url);
      const body: string = i.body ?? "";
      return { key: `#${i.number}`, summary: i.title, status: i.labels.map((l: any) => l.name).join(", "), description: body, links: [...new Set([...prs, ...(body.match(/https?:\/\/\S+/g) ?? [])])], url: i.html_url };
    },

    async comment(key, text) {
      await github(`/repos/${repo}/issues/${num(key)}/comments`, { method: "POST", body: JSON.stringify({ body: text }) });
    },

    async setState(key, outcome) {
      await github(`/repos/${repo}/issues/${num(key)}/labels/${encodeURIComponent(config.states.ready)}`, { method: "DELETE" }).catch(() => {}); // already gone
      await github(`/repos/${repo}/issues/${num(key)}/labels`, { method: "POST", body: JSON.stringify({ labels: [config.states[outcome]] }) });
    },

    // shortcut: GitHub's API cannot upload images, so the screenshot stays in the night report.
    async createBug(bug) {
      const [existing] = await open([bug.dedupeKey]);
      const made = existing
        ? { key: `#${existing.number}`, url: existing.html_url }
        : await create(bug.summary, `${bug.description}\n\nRelated: ${bug.relatesTo}${bug.screenshot ? "\nScreenshot of the failing step: in tonight's Alfred report." : ""}`, [config.bugType ?? "bug", ...(config.labels ?? ["alfred"]), bug.dedupeKey]);
      return { ...made, created: !existing };
    },

    async postReport(m, _nightDir, reportUrl) {
      const label = `alfred-${m.id}`.slice(0, 50);
      const [existing] = await open([label]);
      if (existing) return { key: `#${existing.number}`, url: existing.html_url };
      const tickets = m.tickets.filter((t) => t.started).map((t) => t.key).join(" ");
      return create(reportTitle(m), `${reportMarkdown(m, reportUrl)}\n\nTickets: ${tickets}`, ["alfred", "alfred-night-report", label]);
    },

    async check() {
      return `GitHub Issues ${repo}: ${(await open([config.states.ready])).length} open issue(s) labelled ${config.states.ready}`;
    },
  };
}
