// Per-PR preview deployments: each PR is tested alone on its own preview, against envs.base (staging, or a
// base-branch alias). The provider's API finds the ready, non-production deployment built from the PR's head commit,
// which is also what makes the preview URL safe to test (it vouches it is not production).
// Env: VERCEL_TOKEN · NETLIFY_TOKEN · CLOUDFLARE_API_TOKEN (Pages read).
import { execSync } from "node:child_process";
import type { Project } from "../../config.js";
import { http, secret, type Env, type EnvProvider } from "../../ports.js";
import { deployedSha } from "./static.js";

type Find = (sha: string) => Promise<string | undefined>; // the preview URL for a commit, once it is ready

const same = (a = "", b = "") => !!a && !!b && (a.startsWith(b) || b.startsWith(a));

export const vercel = (c: { projectId: string; teamId?: string }): Find => async (sha) => {
  const team = c.teamId ? `&teamId=${c.teamId}` : "";
  const { deployments } = await http("Vercel", `https://api.vercel.com/v6/deployments?projectId=${c.projectId}&limit=50${team}`, { headers: { Authorization: `Bearer ${secret("VERCEL_TOKEN", "a Vercel token")}` } });
  const d = deployments.find((d: any) => same(d.meta?.githubCommitSha ?? d.meta?.gitlabCommitSha ?? d.meta?.bitbucketCommitSha, sha) && (d.state ?? d.readyState) === "READY" && d.target !== "production");
  return d && `https://${d.url}`;
};

export const netlify = (c: { siteId: string }): Find => async (sha) => {
  const deploys = await http("Netlify", `https://api.netlify.com/api/v1/sites/${c.siteId}/deploys?per_page=50`, { headers: { Authorization: `Bearer ${secret("NETLIFY_TOKEN", "a Netlify token")}` } });
  const d = deploys.find((d: any) => same(d.commit_ref, sha) && d.state === "ready" && d.context !== "production");
  return d && (d.deploy_ssl_url ?? d.links?.permalink);
};

export const cloudflarePages = (c: { accountId: string; project: string }): Find => async (sha) => {
  const { result } = await http("Cloudflare", `https://api.cloudflare.com/client/v4/accounts/${c.accountId}/pages/projects/${c.project}/deployments?env=preview`, { headers: { Authorization: `Bearer ${secret("CLOUDFLARE_API_TOKEN", "a Cloudflare API token with Pages read")}` } });
  const d = result.find((d: any) => same(d.deployment_trigger?.metadata?.commit_hash, sha) && d.environment === "preview" && d.latest_stage?.status === "success");
  return d?.url;
};

export function previewEnvs(project: Project, find: Find, provider: string): EnvProvider {
  const { envs } = project.config;
  return {
    async open(side, { change, ref }): Promise<Env> {
      if (side === "base") {
        const sha = (await deployedSha(envs.base!, envs.version)) ?? execSync(`git rev-parse ${ref}`, { cwd: project.repo, encoding: "utf8" }).trim();
        return { ref: "staging", sha, url: envs.base!, repo: project.repo, stop: () => {} };
      }
      if (!change) throw new Error(`${provider} previews are per PR: this job has no PR to find a preview for`);
      const url = await find(change.headSha);
      if (!url) throw new Error(`No ready ${provider} preview for PR #${change.number} (${change.headSha.slice(0, 7)})`);
      return { ref: change.headRef, sha: change.headSha, url, repo: project.repo, stop: () => {} };
    },
    async deployed(change) {
      const url = await find(change.headSha);
      return url ? { ok: true, note: `preview ${url}` } : { ok: false, note: `PR #${change.number} (${change.headSha.slice(0, 7)}) has no ready ${provider} preview yet` };
    },
    async check() {
      const res = await fetch(envs.base!).catch(() => undefined);
      if (!res) throw new Error(`base env ${envs.base} is not reachable`);
      await find("0000000"); // proves the token and project id work (no deployment matches this commit)
      return `base ${envs.base} up; ${provider} API reachable`;
    },
  };
}
