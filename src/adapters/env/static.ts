// Hosted test environments at fixed URLs (Railway, Render, a VM…): base = the product as it is (staging),
// head = a shared QA env that runs the changes under test. Which commit an env runs comes from `envs.version`:
// a JSON endpoint field, a response header, a <meta> tag, or nothing (then Alfred cannot check deploys).
import { execSync } from "node:child_process";
import type { Project, Version } from "../../config.js";
import { http, type Env, type EnvProvider } from "../../ports.js";

const at = (o: any, path: string) => path.split(".").reduce((v, k) => v?.[k], o);

/** The commit a hosted env reports, or undefined when the config has no way to tell. */
export async function deployedSha(url: string, v: Version | undefined): Promise<string | undefined> {
  if (!v || v === "none") return undefined;
  if (v.header) return (await fetch(url)).headers.get(v.header) ?? undefined;
  if (v.meta) {
    const html = await (await fetch(url)).text();
    const tag = html.match(new RegExp(`<meta[^>]*name=["']${v.meta}["'][^>]*>`, "i"))?.[0];
    return tag?.match(/content=["']([^"']+)/i)?.[1];
  }
  const body = await http("Version check", new URL(v.path ?? "/", url).href);
  const sha = v.field ? at(body, v.field) : body;
  return sha ? String(sha).trim() : undefined;
}

export function staticEnvs(project: Project): EnvProvider {
  const { envs } = project.config;
  const git = (cmd: string) => execSync(`git ${cmd}`, { cwd: project.repo, encoding: "utf8", stdio: "pipe" }).trim();
  return {
    async open(side, { ref }): Promise<Env> {
      const url = envs[side]!;
      const sha = (await deployedSha(url, envs.version)) ?? (side === "base" ? git(`rev-parse ${ref}`) : "unknown");
      return { ref: side === "base" ? "staging" : "qa", sha, url, repo: project.repo, stop: () => {} };
    },
    // Shared QA runs a merge of several PRs: the change is deployed when its head commit is part of what QA runs.
    async deployed(change) {
      const sha = await deployedSha(envs.head!, envs.version);
      if (!sha) return { ok: true, note: "no version check configured (envs.version); assuming the change is deployed" };
      try {
        execSync(`git merge-base --is-ancestor ${change.headSha} ${sha}`, { cwd: project.repo, stdio: "ignore" });
        return { ok: true, note: `QA runs ${sha.slice(0, 7)}` };
      } catch {
        return { ok: false, note: `PR #${change.number} (${change.headSha.slice(0, 7)}) is not deployed to QA yet (QA runs ${sha.slice(0, 7)})` };
      }
    },
    async check() {
      const out: string[] = [];
      for (const side of ["base", "head"] as const) {
        const url = envs[side];
        if (!url) continue;
        const res = await fetch(url).catch((e) => ({ ok: false, status: String(e.message) }) as any);
        if (!res.ok && res.status !== 401 && res.status !== 403) throw new Error(`${side} env ${url} is not reachable (${res.status})`);
        const sha = await deployedSha(url, envs.version);
        out.push(`${side} ${url} up${sha ? `, runs ${sha.slice(0, 7)}` : envs.version && envs.version !== "none" ? ", but the version check found no commit" : ""}`);
      }
      return out.join("; ");
    },
  };
}
