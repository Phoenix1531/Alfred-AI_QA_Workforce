// Local previews: one git worktree + dev server per ref under test, with the commands from envs.local
// (e.g. install: pnpm install, prepare: pnpm db:push, start: pnpm dev --port $PORT).
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import type { Project } from "../../config.js";
import type { Env, EnvProvider } from "../../ports.js";

const sh = (cmd: string, cwd: string) => execSync(cmd, { cwd, stdio: "pipe", encoding: "utf8" }).trim();

export function localEnvs(project: Project): EnvProvider {
  const local = project.config.envs.local!;
  return {
    async open(side, { ref, port = side === "base" ? 3201 : 3202 }): Promise<Env> {
      const sha = sh(`git rev-parse ${ref}`, project.repo);
      const dir = `${project.repo}-envs/${ref.replace(/[^\w.-]/g, "_")}`;
      if (!existsSync(dir)) sh(`git worktree add --detach "${dir}" ${sha}`, project.repo);
      else sh(`git checkout -q --detach ${sha}`, dir);
      if (local.install) sh(local.install, dir);
      if (local.prepare) sh(local.prepare, dir);

      const server: ChildProcess = spawn(local.start.replaceAll("$PORT", String(port)), {
        cwd: dir,
        shell: true,
        stdio: "ignore",
        detached: true, // own process group, so stop() also kills the dev server's children
        env: { ...process.env, PORT: String(port) },
      });
      const stop = () => {
        try {
          process.kill(-server.pid!, "SIGTERM");
        } catch {}
      };
      const url = `http://localhost:${port}`;
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        if (await fetch(url + (local.ready ?? "/")).then((r) => r.status < 500, () => false)) {
          // Dev servers often compile a route on first hit; warm them so the first scenario doesn't time out.
          for (const path of local.warm ?? []) await fetch(url + path).catch(() => {});
          return { ref, sha, url, repo: dir, stop };
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      stop();
      throw new Error(`Preview for ${ref} did not start on ${url} within 180s (envs.local.start: ${local.start})`);
    },
    async deployed() {
      return { ok: true, note: "built locally from the PR branch" };
    },
    async check() {
      return `local previews: ${[local.install, local.prepare, local.start].filter(Boolean).join(" → ")}`;
    },
  };
}
