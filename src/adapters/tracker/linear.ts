// Linear as the tracker, over its GraphQL API. Env: LINEAR_API_KEY. Team key and state names: alfred.yaml.
// Linked PRs come from the issue's attachments (Linear's GitHub integration attaches them) and its description.
import { readFileSync, statSync } from "node:fs";
import type { AlfredConfig } from "../../config.js";
import { http, secret, type Ticket, type Tracker } from "../../ports.js";
import { reportMarkdown, reportTitle } from "../../report/text.js";

export function linearTracker(config: AlfredConfig["tracker"]): Tracker {
  const teamKey = config.team!;
  const gql = async (query: string, variables: object = {}) => {
    const r = await http("Linear", "https://api.linear.app/graphql", {
      method: "POST",
      headers: { Authorization: secret("LINEAR_API_KEY", "a Linear personal API key"), "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    if (r.errors?.length) throw new Error(`Linear: ${r.errors.map((e: any) => e.message).join("; ")}`);
    return r.data;
  };

  type Team = { id: string; states: { id: string; name: string }[]; labels: { id: string; name: string }[] };
  let team: Team | undefined;
  async function loadTeam(): Promise<Team> {
    if (team) return team;
    const node = (await gql(`query($k:String!){teams(filter:{key:{eq:$k}}){nodes{id states{nodes{id name}} labels(first:250){nodes{id name}}}}}`, { k: teamKey })).teams.nodes[0];
    if (!node) throw new Error(`No Linear team with key ${teamKey}`);
    return (team = { id: node.id, states: node.states.nodes, labels: node.labels.nodes });
  }

  async function labelId(name: string) {
    const t = await loadTeam();
    const found = t.labels.find((l) => l.name === name);
    if (found) return found.id;
    const { issueLabelCreate } = await gql(`mutation($n:String!,$t:String!){issueLabelCreate(input:{name:$n,teamId:$t}){issueLabel{id name}}}`, { n: name, t: t.id });
    t.labels.push(issueLabelCreate.issueLabel);
    return issueLabelCreate.issueLabel.id as string;
  }
  const issueId = async (key: string) => (await gql(`query($id:String!){issue(id:$id){id}}`, { id: key })).issue.id as string;
  const openWithLabel = async (name: string) =>
    (await gql(`query($k:String!,$l:String!){issues(first:1,filter:{team:{key:{eq:$k}},labels:{name:{eq:$l}},state:{type:{nin:["completed","canceled"]}}}){nodes{identifier url id}}}`, { k: teamKey, l: name })).issues.nodes[0];

  async function create(title: string, description: string, labels: string[]) {
    const t = await loadTeam();
    const labelIds = await Promise.all(labels.map(labelId));
    const { issueCreate } = await gql(`mutation($i:IssueCreateInput!){issueCreate(input:$i){issue{id identifier url}}}`, { i: { teamId: t.id, title: title.slice(0, 250), description, labelIds } });
    return issueCreate.issue as { id: string; identifier: string; url: string };
  }

  /** Uploads a screenshot to Linear's storage; returns its URL for a markdown image. */
  async function upload(file: string) {
    const { fileUpload } = await gql(`mutation($s:Int!){fileUpload(contentType:"image/png",filename:"screenshot.png",size:$s){uploadFile{uploadUrl assetUrl headers{key value}}}}`, { s: statSync(file).size });
    const f = fileUpload.uploadFile;
    const headers = Object.fromEntries([["Content-Type", "image/png"], ["Cache-Control", "public, max-age=31536000"], ...f.headers.map((h: any) => [h.key, h.value])]);
    const res = await fetch(f.uploadUrl, { method: "PUT", headers, body: readFileSync(file) });
    if (!res.ok) throw new Error(`Linear upload → ${res.status}`);
    return f.assetUrl as string;
  }

  async function relate(a: string, b: string) {
    await gql(`mutation($a:String!,$b:String!){issueRelationCreate(input:{issueId:$a,relatedIssueId:$b,type:related}){success}}`, { a: await issueId(a), b: await issueId(b) }).catch(() => {}); // already related
  }

  return {
    name: "Linear",
    readyTickets: async () =>
      (await gql(`query($k:String!,$s:String!){issues(first:100,filter:{team:{key:{eq:$k}},state:{name:{eq:$s}}}){nodes{identifier}}}`, { k: teamKey, s: config.states.ready })).issues.nodes.map((i: any) => i.identifier),

    async getTicket(key): Promise<Ticket> {
      const { issue } = await gql(`query($id:String!){issue(id:$id){identifier title description url state{name} attachments{nodes{url}}}}`, { id: key });
      const description: string = issue.description ?? "";
      const links = [...issue.attachments.nodes.map((a: any) => a.url), ...(description.match(/https?:\/\/\S+/g) ?? [])];
      return { key: issue.identifier, summary: issue.title, status: issue.state.name, description, links: [...new Set(links as string[])], url: issue.url };
    },

    async comment(key, body) {
      await gql(`mutation($i:String!,$b:String!){commentCreate(input:{issueId:$i,body:$b}){success}}`, { i: await issueId(key), b: body });
    },

    async setState(key, outcome) {
      const name = config.states[outcome];
      const state = (await loadTeam()).states.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (!state) throw new Error(`Linear team ${teamKey} has no state "${name}"`);
      await gql(`mutation($i:String!,$s:String!){issueUpdate(id:$i,input:{stateId:$s}){success}}`, { i: await issueId(key), s: state.id });
    },

    async createBug(bug) {
      const existing = await openWithLabel(bug.dedupeKey);
      let made = existing;
      if (!made) {
        const shot = bug.screenshot ? `\n\n![Screen at the failing step](${await upload(bug.screenshot)})` : "";
        made = await create(bug.summary, bug.description + shot, [config.bugType ?? "Bug", ...(config.labels ?? ["alfred"]), bug.dedupeKey]);
      }
      await relate(made.identifier, bug.relatesTo);
      return { key: made.identifier, url: made.url, created: !existing };
    },

    async postReport(m, _nightDir, reportUrl) {
      const label = `alfred-${m.id}`;
      const made = (await openWithLabel(label)) ?? (await create(reportTitle(m), reportMarkdown(m, reportUrl), ["alfred", "alfred-night-report", label]));
      for (const t of m.tickets.filter((t) => t.started)) await relate(made.identifier, t.key);
      return { key: made.identifier, url: made.url };
    },

    async check() {
      const t = await loadTeam();
      const missing = Object.values(config.states).filter((s) => !t.states.some((x) => x.name.toLowerCase() === s.toLowerCase()));
      if (missing.length) throw new Error(`Linear team ${teamKey} has no state ${missing.map((s) => `"${s}"`).join(", ")} (has: ${t.states.map((s) => s.name).join(", ")})`);
      return `Linear team ${teamKey}: ${(await this.readyTickets()).length} issue(s) in ${config.states.ready}`;
    },
  };
}
