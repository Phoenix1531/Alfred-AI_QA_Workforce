// Jira Cloud REST v3 through Atlassian's API gateway, with an API token (Basic auth).
// Env: JIRA_BASE_URL (https://<site>.atlassian.net), JIRA_EMAIL, JIRA_API_TOKEN. Project and states: alfred.yaml.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AlfredConfig } from "../../config.js";
import { http, secret, type Ticket, type Tracker } from "../../ports.js";
import { nightReportAdf } from "../../report/jira.js";
import { hhmm, longDate } from "../../report/model.js";

/** Atlassian Document Format → plain text (paragraphs and list items on their own lines). */
export function adfToText(node: any): string {
  if (!node) return "";
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "inlineCard") return node.attrs?.url ?? "";
  const inner = (node.content ?? []).map(adfToText).join("");
  return ["paragraph", "heading", "listItem", "codeBlock"].includes(node.type) ? `${inner}\n` : inner;
}

/** Plain text → ADF: one paragraph per line, URLs become links. */
export function textToAdf(text: string) {
  return {
    type: "doc",
    version: 1,
    content: text.split("\n").map((line) => ({
      type: "paragraph",
      content: line
        ? line.split(/(https?:\/\/\S+)/).filter(Boolean).map((part) =>
            /^https?:\/\//.test(part) ? { type: "text", text: part, marks: [{ type: "link", attrs: { href: part } }] } : { type: "text", text: part },
          )
        : [],
    })),
  };
}

export function jiraTracker(config: AlfredConfig["tracker"]): Tracker {
  const project = config.project!;
  const site = () => secret("JIRA_BASE_URL", "your Jira site, e.g. https://acme.atlassian.net");
  let api: string | undefined;

  async function jira(path: string, init: RequestInit = {}): Promise<any> {
    if (!api) {
      const { cloudId } = await http("Jira", `${site()}/_edge/tenant_info`);
      api = `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3`;
    }
    const auth = Buffer.from(`${secret("JIRA_EMAIL", "the Jira account Alfred acts as")}:${secret("JIRA_API_TOKEN", "a Jira API token")}`).toString("base64");
    return http("Jira", api + path, {
      ...init,
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: "application/json",
        ...(typeof init.body === "string" && { "Content-Type": "application/json" }),
        ...init.headers,
      },
    });
  }

  const url = (key: string) => `${site()}/browse/${key}`;
  const search = async (jql: string, max = 50): Promise<string[]> =>
    (await jira(`/search/jql?jql=${encodeURIComponent(jql)}&fields=summary&maxResults=${max}`)).issues.map((i: any) => i.key);

  async function createIssue(issue: { type: string; summary: string; description: string | object; labels: string[] }): Promise<string> {
    const { key } = await jira("/issue", {
      method: "POST",
      body: JSON.stringify({
        fields: {
          project: { key: project },
          issuetype: { name: issue.type },
          summary: issue.summary.slice(0, 250),
          description: typeof issue.description === "string" ? textToAdf(issue.description) : issue.description,
          labels: issue.labels,
        },
      }),
    });
    return key;
  }

  async function attach(key: string, file: string) {
    const form = new FormData();
    form.append("file", new Blob([readFileSync(file)]), file.split("/").pop());
    await jira(`/issue/${key}/attachments`, { method: "POST", body: form, headers: { "X-Atlassian-Token": "no-check" } }); // Jira's CSRF guard for uploads
  }

  /** "Relates" link between two issues, unless one already exists. */
  async function link(a: string, b: string) {
    const { fields } = await jira(`/issue/${a}?fields=issuelinks`);
    if (!fields.issuelinks.some((l: any) => (l.inwardIssue ?? l.outwardIssue)?.key === b)) {
      await jira("/issueLink", { method: "POST", body: JSON.stringify({ type: { name: "Relates" }, inwardIssue: { key: a }, outwardIssue: { key: b } }) });
    }
  }

  return {
    name: "Jira",
    readyTickets: () => search(`project = ${project} AND status = "${config.states.ready}" ORDER BY created ASC`),

    async getTicket(key): Promise<Ticket> {
      const issue = await jira(`/issue/${key}?fields=summary,status,description`);
      const remote: any[] = await jira(`/issue/${key}/remotelink`);
      const description = adfToText(issue.fields.description).trim();
      const urls = [...remote.map((r) => r.object?.url), ...(description.match(/https?:\/\/\S+/g) ?? [])].filter(Boolean);
      return { key, summary: issue.fields.summary, status: issue.fields.status.name, description, links: [...new Set(urls as string[])], url: url(key) };
    },

    async comment(key, text) {
      await jira(`/issue/${key}/comment`, { method: "POST", body: JSON.stringify({ body: textToAdf(text) }) });
    },

    async setState(key, outcome) {
      const status = config.states[outcome];
      const { transitions } = await jira(`/issue/${key}/transitions`);
      const t = transitions.find((t: any) => t.to.name.toLowerCase() === status.toLowerCase());
      if (!t) throw new Error(`${key}: no transition to "${status}" (have: ${transitions.map((t: any) => t.to.name).join(", ")})`);
      await jira(`/issue/${key}/transitions`, { method: "POST", body: JSON.stringify({ transition: { id: t.id } }) });
    },

    // Uses the Bug issue type (or alfred.yaml's bugType) when the project has it, else a Task labelled "bug".
    async createBug(bug) {
      const [existing] = await search(`project = ${project} AND labels = "${bug.dedupeKey}" AND statusCategory != Done`, 1);
      let key = existing;
      if (!key) {
        const { issueTypes } = await jira(`/issue/createmeta/${project}/issuetypes`);
        const wanted = config.bugType ?? "Bug";
        const has = issueTypes.some((t: any) => t.name === wanted);
        key = await createIssue({
          type: has ? wanted : "Task",
          summary: bug.summary,
          description: bug.description,
          labels: [...(config.labels ?? ["alfred"]), bug.dedupeKey, ...(has ? [] : ["bug"])],
        });
        if (bug.screenshot) await attach(key, bug.screenshot);
      }
      await link(key, bug.relatesTo);
      return { key, url: url(key), created: !existing };
    },

    // One issue per night: summary, tickets table and bugs in ADF, the HTML report attached, linked to every ticket.
    async postReport(m, nightDir) {
      const label = `alfred-${m.id}`;
      let [key] = await search(`project = ${project} AND labels = "${label}"`, 1);
      if (!key) {
        key = await createIssue({
          type: "Task",
          summary: `Alfred nightly QA report — ${longDate(m.started)}, ${hhmm(m.started)}–${hhmm(m.finished)}`,
          description: nightReportAdf(m),
          labels: ["alfred", "alfred-night-report", label],
        });
        const html = join(nightDir, "report-alfred.html");
        if (existsSync(html)) await attach(key, html);
      }
      for (const t of m.tickets.filter((t) => t.started)) await link(key, t.key);
      return { key, url: url(key) };
    },

    async check() {
      const states = (await jira(`/project/${project}/statuses`)).flatMap((t: any) => t.statuses.map((s: any) => s.name));
      const missing = Object.values(config.states).filter((s) => !states.some((x: string) => x.toLowerCase() === s.toLowerCase()));
      if (missing.length) throw new Error(`Jira project ${project} has no status ${missing.map((s) => `"${s}"`).join(", ")} (has: ${[...new Set(states)].join(", ")})`);
      return `Jira project ${project}: ${(await search(`project = ${project} AND status = "${config.states.ready}"`)).length} ticket(s) in ${config.states.ready}`;
    },
  };
}
