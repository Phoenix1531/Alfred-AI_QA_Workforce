// Adapter mapping against recorded API shapes: fetch is replaced by a router of canned responses.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { azureBoards, azureRepos } from "../src/adapters/azure-devops.ts";
import { previewEnvs, vercel, netlify, cloudflarePages } from "../src/adapters/env/previews.ts";
import { slack, teams } from "../src/adapters/notify/chat.ts";
import { githubIssues } from "../src/adapters/tracker/github-issues.ts";
import { linearTracker } from "../src/adapters/tracker/linear.ts";
import { html, reportMarkdown } from "../src/report/text.ts";

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));
Object.assign(process.env, { AZURE_DEVOPS_TOKEN: "t", GITHUB_TOKEN: "t", LINEAR_API_KEY: "t", VERCEL_TOKEN: "t", NETLIFY_TOKEN: "t", CLOUDFLARE_API_TOKEN: "t", SLACK_WEBHOOK_URL: "https://hooks.slack.test/x", TEAMS_WEBHOOK_URL: "https://teams.test/x" });

type Call = { url: string; method: string; body: any };
function mock(routes: [string | RegExp, (url: string, body: any) => unknown][]) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: any, init: RequestInit = {}) => {
    const url = String(input);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ url, method: init.method ?? "GET", body });
    const route = routes.find(([m]) => (typeof m === "string" ? url.includes(m) : m.test(url)));
    if (!route) return new Response(`not mocked: ${url}`, { status: 404 });
    const out = route[1](url, body);
    return new Response(out === undefined ? "" : JSON.stringify(out), { status: 200 });
  }) as typeof fetch;
  return calls;
}

const states = { ready: "Ready for QA", passed: "Closed", failed: "Active" };

test("Azure Boards: ready tickets come from WIQL on the ready state", async () => {
  const calls = mock([["/wit/wiql", () => ({ workItems: [{ id: 7 }, { id: 9 }] })]]);
  const t = azureBoards({ type: "azure-boards", org: "acme", project: "Shop", states });
  assert.deepEqual(await t.readyTickets(), ["7", "9"]);
  assert.match(calls[0].body.query, /\[System.State\] = 'Ready for QA'/);
});

test("Azure Boards: a ticket's linked PR arrives as an artifact link", async () => {
  mock([["/wit/workitems/7", () => ({ fields: { "System.Title": "Faster checkout", "System.State": "Ready for QA", "System.Description": "<p>Make it <b>fast</b></p>" }, relations: [{ rel: "ArtifactLink", url: "vstfs:///Git/PullRequestId/p1%2Fr1%2F42" }] })]]);
  const ticket = await azureBoards({ type: "azure-boards", org: "acme", project: "Shop", states }).getTicket("7");
  assert.equal(ticket.description, "Make it fast");
  assert.deepEqual(ticket.links, ["vstfs:///Git/PullRequestId/p1%2Fr1%2F42"]);
  assert.equal(ticket.url, "https://dev.azure.com/acme/Shop/_workitems/edit/7");
});

test("Azure Boards: a bug is filed once per dedupe tag, as a Bug with repro steps", async () => {
  let existing: { id: number }[] = [];
  const calls = mock([
    ["/wit/wiql", () => ({ workItems: existing })],
    ["/wit/workitems/$Bug", () => ({ id: 31 })],
    [/\/wit\/workitems\/\d+\?/, () => ({})],
  ]);
  const t = azureBoards({ type: "azure-boards", org: "acme", project: "Shop", states });
  const first = await t.createBug({ summary: "Total is wrong", description: "Steps:\n- add item", relatesTo: "7", dedupeKey: "alfred-7-REG-TOTAL" });
  assert.deepEqual(first, { key: "31", url: "https://dev.azure.com/acme/Shop/_workitems/edit/31", created: true });
  const create = calls.find((c) => c.url.includes("$Bug"))!;
  assert.ok(create.body.some((op: any) => op.path === "/fields/Microsoft.VSTS.TCM.ReproSteps" && op.value.includes("<li>add item</li>")));
  assert.ok(create.body.some((op: any) => op.path === "/fields/System.Tags" && op.value.includes("alfred-7-REG-TOTAL")));
  existing = [{ id: 31 }];
  assert.equal((await t.createBug({ summary: "x", description: "y", relatesTo: "7", dedupeKey: "alfred-7-REG-TOTAL" })).created, false);
});

test("Azure Repos: finds the PR from the work item's artifact link", async () => {
  mock([["/pullrequests/42", () => ({ pullRequestId: 42, title: "Faster checkout", sourceRefName: "refs/heads/feature/fast", targetRefName: "refs/heads/main", lastMergeSourceCommit: { commitId: "abc1234def" } })]]);
  const change = await azureRepos({ type: "azure-repos", org: "acme", project: "Shop", repo: "web" }).findChange({ key: "7", summary: "", status: "", description: "", url: "", links: ["vstfs:///Git/PullRequestId/p1%2Fr1%2F42"] });
  assert.deepEqual(change, { number: 42, url: "https://dev.azure.com/acme/Shop/_git/web/pullrequest/42", title: "Faster checkout", headRef: "feature/fast", baseRef: "main", headSha: "abc1234def" });
});

test("GitHub Issues: ready = open issues with the label (PRs excluded); verdict swaps the label", async () => {
  const calls = mock([
    [/\/issues\?state=open/, () => [{ number: 3, html_url: "u3" }, { number: 4, pull_request: {} }]],
    [/\/issues\/3\/labels/, () => []],
  ]);
  const t = githubIssues({ type: "github-issues", repo: "acme/shop", states: { ready: "ready-for-qa", passed: "qa-passed", failed: "qa-failed" } });
  assert.deepEqual(await t.readyTickets(), ["#3"]);
  await t.setState("#3", "failed");
  assert.ok(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/issues/3/labels/ready-for-qa")));
  assert.deepEqual(calls.find((c) => c.method === "POST")!.body, { labels: ["qa-failed"] });
});

test("GitHub Issues: the PR comes from the issue timeline", async () => {
  mock([
    [/\/issues\/3\/timeline/, () => [{ event: "cross-referenced", source: { issue: { pull_request: {}, html_url: "https://github.com/acme/shop/pull/12" } } }, { event: "labeled" }]],
    [/\/issues\/3$/, () => ({ number: 3, title: "Fix totals", body: "See https://example.com/spec", labels: [{ name: "ready-for-qa" }], html_url: "https://github.com/acme/shop/issues/3" })],
  ]);
  const ticket = await githubIssues({ type: "github-issues", repo: "acme/shop", states: { ready: "r", passed: "p", failed: "f" } }).getTicket("#3");
  assert.deepEqual(ticket.links, ["https://github.com/acme/shop/pull/12", "https://example.com/spec"]);
});

test("Linear: moving a ticket to a state the team does not have is a clear error", async () => {
  mock([["api.linear.app", (_u, body) => (body.query.includes("teams") ? { data: { teams: { nodes: [{ id: "T", states: { nodes: [{ id: "s1", name: "Ready for QA" }, { id: "s2", name: "Done" }] }, labels: { nodes: [] } }] } } } : { data: { issue: { id: "I" } } })]]);
  const t = linearTracker({ type: "linear", team: "ENG", states: { ready: "Ready for QA", passed: "Done", failed: "In Review" } });
  await assert.rejects(t.setState("ENG-1", "failed"), /no state "In Review"/);
});

test("previews: the ready, non-production deployment of the PR's commit is the head env", async () => {
  mock([
    ["api.vercel.com", () => ({ deployments: [
      { url: "shop-prod.vercel.app", state: "READY", target: "production", meta: { githubCommitSha: "abc1234" } },
      { url: "shop-git-fix.vercel.app", state: "BUILDING", meta: { githubCommitSha: "abc1234" } },
      { url: "shop-abc.vercel.app", state: "READY", target: null, meta: { githubCommitSha: "abc1234def" } },
    ] })],
    ["api.netlify.com", () => [{ commit_ref: "abc1234def", state: "ready", context: "deploy-preview", deploy_ssl_url: "https://deploy-preview-5--shop.netlify.app" }]],
    ["api.cloudflare.com", () => ({ result: [{ url: "https://abc.shop.pages.dev", environment: "preview", latest_stage: { status: "success" }, deployment_trigger: { metadata: { commit_hash: "abc1234def" } } }] })],
  ]);
  assert.equal(await vercel({ projectId: "p" })("abc1234def"), "https://shop-abc.vercel.app");
  assert.equal(await netlify({ siteId: "s" })("abc1234def"), "https://deploy-preview-5--shop.netlify.app");
  assert.equal(await cloudflarePages({ accountId: "a", project: "shop" })("abc1234def"), "https://abc.shop.pages.dev");
  const envs = previewEnvs({ repo: ".", config: { envs: { base: "https://staging.shop.dev" } } } as any, vercel({ projectId: "p" }), "Vercel");
  assert.deepEqual(await envs.deployed({ number: 5, url: "", title: "", headRef: "fix", baseRef: "main", headSha: "fff0000" }), { ok: false, note: "PR #5 (fff0000) has no ready Vercel preview yet" });
});

const night: any = {
  id: "night-1", words: { app: "Shop", tracker: "Jira", ready: "Ready for QA", passed: "Done", failed: "In Progress", base: "main", mode: "shared" },
  started: "2026-12-24T17:30:00Z", finished: "2026-12-24T23:30:00Z",
  tickets: [{ key: "SHOP-1", summary: "Totals", outcome: "failed", started: true }, { key: "SHOP-2", summary: "Search", outcome: "passed", started: true }],
  bugs: [{ key: "SHOP-9", url: "https://x/SHOP-9", title: "Total ignores discounts", ticket: "SHOP-1", pr: 4, verdict: "regression" }],
  suite: [{ status: "validated", scenarios: ["REG-DISCOUNT-TOTAL"] }], selfIssues: [{ kind: "flaky", key: "SHOP-2", message: "REG-SEARCH was flaky" }],
};

test("report text: headline, bugs, Tirion's tests and Alfred's own problems", () => {
  const md = reportMarkdown(night, "https://reports/x");
  assert.match(md, /\*\*1 regression caught\.\*\* 2\/2 tickets tested: 1 passed, 1 failed/);
  assert.match(md, /- \[SHOP-9\]\(https:\/\/x\/SHOP-9\) Total ignores discounts \(from SHOP-1, PR #4\)/);
  assert.match(md, /REG-DISCOUNT-TOTAL/);
  assert.match(md, /- SHOP-2: REG-SEARCH was flaky/);
  assert.match(html(md), /<ul><li><a href="https:\/\/x\/SHOP-9">SHOP-9<\/a> Total ignores discounts/);
});

test("Slack and Teams get the summary with a link to the full report", async () => {
  const calls = mock([["hooks.slack.test", () => undefined], ["teams.test", () => undefined]]);
  await slack("SLACK_WEBHOOK_URL").nightReport(night, "", "https://reports/x");
  await teams("TEAMS_WEBHOOK_URL").nightReport(night, "", "https://reports/x");
  const [s, t] = calls;
  assert.equal(s.body.blocks[0].type, "header");
  assert.match(s.body.blocks[1].text.text, /<https:\/\/x\/SHOP-9\|SHOP-9>/);
  assert.equal(s.body.blocks[2].elements[0].url, "https://reports/x");
  assert.equal(t.body.attachments[0].content.type, "AdaptiveCard");
  assert.equal(t.body.attachments[0].content.actions[0].url, "https://reports/x");
});
