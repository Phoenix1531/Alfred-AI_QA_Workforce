// Commit-specific preview environments: one git worktree + Next dev server per ref under test.
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import type { Project } from "./actions.js";

export type PreviewEnv = { ref: string; sha: string; dir: string; project: Project; stop: () => void };

const sh = (cmd: string, cwd: string) => execSync(cmd, { cwd, stdio: "pipe", encoding: "utf8" }).trim();

/** A hosted env (staging, QA) as a PreviewEnv: nothing to start, sha comes from FlexFit's /api/version. */
export async function remoteEnv(project: Project, url: string): Promise<PreviewEnv> {
  const v = await fetch(`${url}/api/version`).then((r) => r.json());
  if (!v.sha) throw new Error(`${url}/api/version reports no deployed commit`);
  return { ref: v.env, sha: v.sha, dir: project.repo, project: { ...project, baseUrl: url, reset: project.envs!.reset }, stop: () => {} };
}

/** Is commit `sha` part of what QA runs? Needs the commits fetched locally (night does `git fetch origin`). */
export async function deployedToQa(project: Project, sha: string) {
  const { sha: deployed } = await remoteEnv(project, project.envs!.head);
  try {
    execSync(`git merge-base --is-ancestor ${sha} ${deployed}`, { cwd: project.repo, stdio: "ignore" });
    return { deployed, ok: true };
  } catch {
    return { deployed, ok: false };
  }
}

export async function startPreview(project: Project, ref: string, port: number): Promise<PreviewEnv> {
  const sha = sh(`git rev-parse ${ref}`, project.repo);
  const dir = `${project.repo}-envs/${ref.replace(/[^\w.-]/g, "_")}`;
  if (!existsSync(dir)) sh(`git worktree add --detach "${dir}" ${sha}`, project.repo);
  else sh(`git checkout -q --detach ${sha}`, dir);
  sh("pnpm install --frozen-lockfile --prefer-offline", dir);
  sh("pnpm db:push --force", dir);

  const server: ChildProcess = spawn("pnpm", ["exec", "next", "dev", "--port", String(port)], {
    cwd: dir,
    stdio: "ignore",
    detached: true, // own process group, so stop() also kills Next's child processes
  });
  const stop = () => {
    try {
      process.kill(-server.pid!, "SIGTERM");
    } catch {}
  };

  const baseUrl = `http://localhost:${port}`;
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    const up = await fetch(`${baseUrl}/login`).then((r) => r.ok, () => false);
    if (up) {
      // Next dev compiles each route on first hit; warm them so the first scenario doesn't time out.
      for (const path of ["/dashboard", "/schedule", "/api/trpc/auth.me"]) await fetch(baseUrl + path).catch(() => {});
      return { ref, sha, dir, project: { ...project, repo: dir, baseUrl }, stop };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  stop();
  throw new Error(`Preview for ${ref} did not start on ${baseUrl} within 120s`);
}
