// Azure DevOps: Boards work items as tickets, Repos pull requests as changes. REST API 7.1 with a personal access
// token (Basic auth, empty user). Env: AZURE_DEVOPS_TOKEN (Work Items read & write; Code read & write for Repos).
import { readFileSync } from "node:fs";
import type { AlfredConfig } from "../config.js";
import { http, secret, type Change, type CodeHost, type Ticket, type Tracker } from "../ports.js";
import { html, reportMarkdown, reportTitle } from "../report/text.js";

const auth = () => `Basic ${Buffer.from(`:${secret("AZURE_DEVOPS_TOKEN", "an Azure DevOps personal access token")}`).toString("base64")}`;
const ado = (url: string, init: RequestInit = {}, type = "application/json") =>
  http("Azure DevOps", url, { ...init, headers: { Authorization: auth(), Accept: "application/json", ...(init.body ? { "Content-Type": type } : {}), ...init.headers } });
const patch = (ops: object[]) => ({ method: "PATCH", body: JSON.stringify(ops) });
const PATCH_TYPE = "application/json-patch+json";
const text = (htmlText = "") => htmlText.replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
const esc = (s: string) => s.replace(/'/g, "''"); // WIQL string literal

export function azureBoards(config: AlfredConfig["tracker"]): Tracker {
  const org = config.org!;
  const project = config.project!;
  const api = `https://dev.azure.com/${org}/${encodeURIComponent(project)}/_apis`;
  const url = (id: string) => `https://dev.azure.com/${org}/${encodeURIComponent(project)}/_workitems/edit/${id}`;
  const itemUrl = (id: string) => `https://dev.azure.com/${org}/_apis/wit/workItems/${id}`;
  const wiql = async (where: string): Promise<string[]> =>
    (await ado(`${api}/wit/wiql?api-version=7.1`, { method: "POST", body: JSON.stringify({ query: `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${where} ORDER BY [System.CreatedDate] ASC` }) })).workItems.map((w: any) => String(w.id));
  const CLOSED = "[System.State] NOT IN ('Closed', 'Done', 'Removed', 'Resolved')";

  async function relate(a: string, b: string) {
    // Azure DevOps rejects a relation that already exists: that is the "already linked" case.
    await ado(`${api}/wit/workitems/${a}?api-version=7.1`, patch([{ op: "add", path: "/relations/-", value: { rel: "System.LinkTypes.Related", url: itemUrl(b) } }]), PATCH_TYPE).catch((e) => {
      if (!/already exists|TF201035/i.test(String(e.message))) throw e;
    });
  }

  async function create(type: string, title: string, body: string, tags: string[], extra: object[] = []) {
    const field = type === "Bug" ? "Microsoft.VSTS.TCM.ReproSteps" : "System.Description";
    const item = await ado(
      `${api}/wit/workitems/$${encodeURIComponent(type)}?api-version=7.1`,
      { method: "POST", body: JSON.stringify([
        { op: "add", path: "/fields/System.Title", value: title.slice(0, 250) },
        { op: "add", path: `/fields/${field}`, value: body },
        { op: "add", path: "/fields/System.Tags", value: tags.join("; ") },
        ...extra,
      ]) },
      PATCH_TYPE,
    );
    return String(item.id);
  }

  return {
    name: "Azure Boards",
    readyTickets: () => wiql(`[System.State] = '${esc(config.states.ready)}'`),

    async getTicket(id): Promise<Ticket> {
      const w = await ado(`${api}/wit/workitems/${id}?$expand=relations&api-version=7.1`);
      const description = [text(w.fields["System.Description"]), text(w.fields["Microsoft.VSTS.Common.AcceptanceCriteria"])].filter(Boolean).join("\n\nAcceptance criteria:\n");
      // Linked pull requests arrive as vstfs:///Git/PullRequestId/<project>%2F<repo>%2F<id> artifact links.
      const links = [...(w.relations ?? []).map((r: any) => r.url), ...(description.match(/https?:\/\/\S+/g) ?? [])];
      return { key: id, summary: w.fields["System.Title"], status: w.fields["System.State"], description, links: [...new Set(links as string[])], url: url(id) };
    },

    async comment(id, body) {
      await ado(`${api}/wit/workItems/${id}/comments?api-version=7.1-preview.4`, { method: "POST", body: JSON.stringify({ text: html(body) }) });
    },

    async setState(id, outcome) {
      await ado(`${api}/wit/workitems/${id}?api-version=7.1`, patch([{ op: "add", path: "/fields/System.State", value: config.states[outcome] }]), PATCH_TYPE);
    },

    async createBug(bug) {
      const [existing] = await wiql(`[System.Tags] CONTAINS '${esc(bug.dedupeKey)}' AND ${CLOSED}`);
      let id = existing;
      if (!id) {
        const extra: object[] = [];
        if (bug.screenshot) {
          const up = await ado(`https://dev.azure.com/${org}/${encodeURIComponent(project)}/_apis/wit/attachments?fileName=screenshot.png&api-version=7.1`, { method: "POST", body: readFileSync(bug.screenshot) }, "application/octet-stream");
          extra.push({ op: "add", path: "/relations/-", value: { rel: "AttachedFile", url: up.url, attributes: { comment: "Screen at the failing step" } } });
        }
        id = await create(config.bugType ?? "Bug", bug.summary, html(bug.description), [...(config.labels ?? ["alfred"]), bug.dedupeKey], extra);
      }
      await relate(id, bug.relatesTo);
      return { key: id, url: url(id), created: !existing };
    },

    async postReport(m, _nightDir, reportUrl) {
      const tag = `alfred-${m.id}`;
      let [id] = await wiql(`[System.Tags] CONTAINS '${esc(tag)}'`);
      id ??= await create("Task", reportTitle(m), html(reportMarkdown(m, reportUrl)), ["alfred", "alfred-night-report", tag]);
      for (const t of m.tickets.filter((t) => t.started)) await relate(id, t.key);
      return { key: id, url: url(id) };
    },

    async check() {
      const ready = await wiql(`[System.State] = '${esc(config.states.ready)}'`);
      return `Azure Boards ${org}/${project}: ${ready.length} work item(s) in ${config.states.ready}`;
    },
  };
}

export function azureRepos(config: AlfredConfig["codeHost"]): CodeHost {
  const org = config.org!;
  const project = config.project!;
  const git = `https://dev.azure.com/${org}/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(config.repo)}`;
  const web = (id: number) => `https://dev.azure.com/${org}/${encodeURIComponent(project)}/_git/${encodeURIComponent(config.repo)}/pullrequest/${id}`;
  const ref = (r: string) => r.replace(/^refs\/heads\//, "");
  const toChange = (pr: any): Change => ({ number: pr.pullRequestId, url: web(pr.pullRequestId), title: pr.title, headRef: ref(pr.sourceRefName), baseRef: ref(pr.targetRefName), headSha: pr.lastMergeSourceCommit?.commitId ?? "" });
  return {
    name: "Azure Repos",
    async findChange(ticket) {
      const linked = ticket.links.map((l) => decodeURIComponent(l).match(/PullRequestId\/[^/]+\/[^/]+\/(\d+)$/)?.[1] ?? l.match(/\/pullrequest\/(\d+)/)?.[1]).find(Boolean);
      if (linked) return toChange(await ado(`${git}/pullrequests/${linked}?api-version=7.1`));
      const { value } = await ado(`${git}/pullrequests?searchCriteria.status=active&$top=100&api-version=7.1`);
      // The work item id as a whole word in the title or branch ("AB#123" or "123-fix"), never inside a longer number.
      const word = new RegExp(`(^|[^\\w])(AB#)?${ticket.key}($|[^\\w])`, "i");
      const pr = value.find((p: any) => word.test(p.title) || word.test(ref(p.sourceRefName)));
      return pr && toChange(pr);
    },
    async openPr(pr) {
      const created = await ado(`${git}/pullrequests?api-version=7.1`, { method: "POST", body: JSON.stringify({ sourceRefName: `refs/heads/${pr.branch}`, targetRefName: `refs/heads/${pr.base}`, title: pr.title, description: pr.body.slice(0, 4000) }) });
      return web(created.pullRequestId);
    },
    async check() {
      const r = await ado(`${git}?api-version=7.1`);
      return `Azure Repos ${org}/${project}/${r.name} (default branch ${ref(r.defaultBranch ?? "")})`;
    },
  };
}
