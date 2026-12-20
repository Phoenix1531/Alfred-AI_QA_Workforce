// Ticket → pull request, through the gh CLI (uses the user's own gh login).
import { execFileSync } from "node:child_process";

export type PullRequest = {
  number: number;
  url: string;
  title: string;
  state: string;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
};

const FIELDS = "number,url,title,state,headRefName,baseRefName,headRefOid";
const gh = (args: string[]) => JSON.parse(execFileSync("gh", args, { encoding: "utf8" }));

/** Finds the ticket's PR: a PR link on the ticket first, else an open PR whose title or branch names the key. */
export function findPr(repo: string, ticketKey: string, links: string[]): PullRequest | undefined {
  const pattern = new RegExp(`github\\.com/${repo}/pull/(\\d+)`, "i");
  const linked = links.map((l) => l.match(pattern)?.[1]).find(Boolean);
  if (linked) return gh(["pr", "view", linked, "--repo", repo, "--json", FIELDS]);

  const open: PullRequest[] = gh(["pr", "list", "--repo", repo, "--state", "open", "--json", FIELDS]);
  const key = ticketKey.toLowerCase();
  return open.find((pr) => pr.title.toLowerCase().includes(key) || pr.headRefName.toLowerCase().includes(key));
}
