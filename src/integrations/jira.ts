// Jira Cloud REST v3 through Atlassian's API gateway, using a scoped API token (Basic auth).
// shortcut: REST instead of the Atlassian MCP server, which refuses API-token calls on this site;
// keep this module's exports and switch the bodies to jira-mcp.ts once MCP works.

export type Ticket = {
  key: string;
  summary: string;
  status: string;
  description: string;
  links: string[]; // every URL found in remote links and the description
  url: string;
};

let api: string | undefined;

async function jira(path: string, init: RequestInit = {}): Promise<any> {
  const site = process.env.JIRA_BASE_URL;
  if (!site || !process.env.JIRA_EMAIL || !process.env.JIRA_API_TOKEN) throw new Error("JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN must be set");
  if (!api) {
    const { cloudId } = await (await fetch(`${site}/_edge/tenant_info`)).json();
    api = `https://api.atlassian.com/ex/jira/${cloudId}/rest/api/3`;
  }
  const auth = Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
  const res = await fetch(api + path, {
    ...init,
    headers: {
      Authorization: `Basic ${auth}`,
      Accept: "application/json",
      ...(typeof init.body === "string" && { "Content-Type": "application/json" }),
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error(`Jira ${init.method ?? "GET"} ${path} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text(); // some writes (links, transitions) succeed with an empty body
  return text ? JSON.parse(text) : undefined;
}

export const project = () => process.env.JIRA_PROJECT_KEY!;
export const browseUrl = (key: string) => `${process.env.JIRA_BASE_URL}/browse/${key}`;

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
            /^https?:\/\//.test(part)
              ? { type: "text", text: part, marks: [{ type: "link", attrs: { href: part } }] }
              : { type: "text", text: part },
          )
        : [],
    })),
  };
}

export async function getTicket(key: string): Promise<Ticket> {
  const issue = await jira(`/issue/${key}?fields=summary,status,description`);
  const remote: any[] = await jira(`/issue/${key}/remotelink`);
  const description = adfToText(issue.fields.description).trim();
  const urls = [...remote.map((r) => r.object?.url), ...(description.match(/https?:\/\/\S+/g) ?? [])].filter(Boolean);
  return {
    key,
    summary: issue.fields.summary,
    status: issue.fields.status.name,
    description,
    links: [...new Set(urls as string[])],
    url: browseUrl(key),
  };
}

export async function search(jql: string, max = 50): Promise<string[]> {
  const res = await jira(`/search/jql?jql=${encodeURIComponent(jql)}&fields=summary&maxResults=${max}`);
  return res.issues.map((i: any) => i.key);
}

export const readyForQa = () => search(`project = ${project()} AND status = "Ready for QA" ORDER BY created ASC`);

export async function transition(key: string, status: string) {
  const { transitions } = await jira(`/issue/${key}/transitions`);
  const t = transitions.find((t: any) => t.to.name.toLowerCase() === status.toLowerCase());
  if (!t) throw new Error(`${key}: no transition to "${status}" (have: ${transitions.map((t: any) => t.to.name).join(", ")})`);
  await jira(`/issue/${key}/transitions`, { method: "POST", body: JSON.stringify({ transition: { id: t.id } }) });
}

export async function comment(key: string, text: string) {
  await jira(`/issue/${key}/comment`, { method: "POST", body: JSON.stringify({ body: textToAdf(text) }) });
}

/** description: plain text (converted to ADF) or a ready ADF document. */
export async function createIssue(issue: { type: string; summary: string; description: string | object; labels: string[] }): Promise<string> {
  const { key } = await jira("/issue", {
    method: "POST",
    body: JSON.stringify({
      fields: {
        project: { key: project() },
        issuetype: { name: issue.type },
        summary: issue.summary.slice(0, 250),
        description: typeof issue.description === "string" ? textToAdf(issue.description) : issue.description,
        labels: issue.labels,
      },
    }),
  });
  return key;
}

/** Uploads a local file (e.g. a failure screenshot) to the issue. */
export async function attach(key: string, file: string) {
  const { readFileSync } = await import("node:fs");
  const form = new FormData();
  form.append("file", new Blob([readFileSync(file)]), file.split("/").pop());
  await jira(`/issue/${key}/attachments`, {
    method: "POST",
    body: form,
    headers: { "X-Atlassian-Token": "no-check" }, // Jira's CSRF guard for uploads

  });
}

/** Adds a link (e.g. the PR) to the ticket's "Web links"; same URL twice is a no-op. */
export async function addRemoteLink(key: string, url: string, title: string) {
  await jira(`/issue/${key}/remotelink`, { method: "POST", body: JSON.stringify({ globalId: url, object: { url, title } }) });
}

/**
 * Files a bug once per `dedupeLabel`: an open issue with that label is returned instead of a new one.
 * Uses the Bug issue type when the project has it, else a Task labelled "bug".
 */
export async function createBug(bug: { summary: string; description: string; relatesTo: string; dedupeLabel: string }) {
  const [existing] = await search(`project = ${project()} AND labels = "${bug.dedupeLabel}" AND statusCategory != Done`, 1);
  let key = existing;
  if (!key) {
    const { issueTypes } = await jira(`/issue/createmeta/${project()}/issuetypes`);
    const hasBug = issueTypes.some((t: any) => t.name === "Bug");
    key = await createIssue({
      type: hasBug ? "Bug" : "Task",
      summary: bug.summary,
      description: bug.description,
      labels: ["alfred", bug.dedupeLabel, ...(hasBug ? [] : ["bug"])],
    });
  }
  await link(key, bug.relatesTo);
  return { key, created: !existing };
}

/** "Relates" link between two issues, unless one already exists. */
export async function link(a: string, b: string) {
  const { fields } = await jira(`/issue/${a}?fields=issuelinks`);
  const linked = fields.issuelinks.some((l: any) => (l.inwardIssue ?? l.outwardIssue)?.key === b);
  if (!linked) {
    await jira("/issueLink", { method: "POST", body: JSON.stringify({ type: { name: "Relates" }, inwardIssue: { key: a }, outwardIssue: { key: b } }) });
  }
}
