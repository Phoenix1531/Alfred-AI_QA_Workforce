// GitHub pull requests over the REST API. Env: GITHUB_TOKEN (falls back to the gh CLI's login when it is installed).
import { execFileSync } from "node:child_process";
import type { AlfredConfig } from "../../config.js";
import { http, type Change, type CodeHost } from "../../ports.js";

let token: string | undefined;
function auth() {
  token ??= process.env.GITHUB_TOKEN ?? (() => {
    try {
      return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
    } catch {
      throw new Error("GITHUB_TOKEN is not set (a token with repo read access; pull_requests write to open Tirion's PRs)");
    }
  })();
  return { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
}

export const github = (path: string, init: RequestInit = {}) =>
  http("GitHub", `https://api.github.com${path}`, { ...init, headers: { ...auth(), ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers } });

const toChange = (pr: any): Change => ({ number: pr.number, url: pr.html_url, title: pr.title, headRef: pr.head.ref, baseRef: pr.base.ref, headSha: pr.head.sha });

export function githubHost(config: AlfredConfig["codeHost"]): CodeHost {
  const repo = config.repo;
  return {
    name: "GitHub",
    /** A PR link on the ticket first, else an open PR whose title or branch names the ticket key. */
    async findChange(ticket) {
      const pattern = new RegExp(`github\\.com/${repo}/pull/(\\d+)`, "i");
      const linked = ticket.links.map((l) => l.match(pattern)?.[1]).find(Boolean);
      if (linked) return toChange(await github(`/repos/${repo}/pulls/${linked}`));
      const open: any[] = await github(`/repos/${repo}/pulls?state=open&per_page=100`);
      // The key as a whole word: KAN-4 must not match KAN-42, and issue #3 must not match branch fix-123.
      const key = ticket.key.replace(/^#/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const word = new RegExp(`(^|[^\\w])#?${key}($|[^\\w])`, "i");
      const pr = open.find((p) => word.test(p.title) || word.test(p.head.ref));
      return pr && toChange(pr);
    },
    async openPr(pr) {
      return (await github(`/repos/${repo}/pulls`, { method: "POST", body: JSON.stringify({ title: pr.title, head: pr.branch, base: pr.base, body: pr.body }) })).html_url;
    },
    async check() {
      const r = await github(`/repos/${repo}`);
      return `GitHub ${r.full_name} (default branch ${r.default_branch})`;
    },
  };
}
