// alfred init — sets Alfred up in the current repo: detects the code host, base branch and stack, asks what it
// cannot detect (or takes flags, for CI), and writes .alfred/ (alfred.yaml, .env.example, package.json) plus
// .gitignore entries. Secrets are never asked for: .env.example lists the variables to fill in.
//   flags: --tracker jira|azure-boards|github-issues|linear  --project KEY  --team KEY
//          --provider static|local|vercel|netlify|cloudflare-pages  --base URL  --head URL  --yes  --force
import { execSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { stringify } from "yaml";
import { configErrors, type AlfredConfig } from "../config.js";

const sh = (cmd: string, cwd: string) => {
  try {
    return execSync(cmd, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  } catch {
    return "";
  }
};

/** Code host, repo and base branch from the git remote. */
export function detectRemote(remote: string): AlfredConfig["codeHost"] | undefined {
  const gh = remote.match(/github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/);
  if (gh) return { type: "github", repo: gh[1] };
  const ado = remote.match(/dev\.azure\.com[:/](?:v3\/)?([^/]+)\/([^/]+)\/(?:_git\/)?([^/]+?)(?:\.git)?$/) ?? remote.match(/([^/.]+)\.visualstudio\.com\/([^/]+)\/_git\/([^/]+)/);
  if (ado) return { type: "azure-repos", org: ado[1], project: decodeURIComponent(ado[2]), repo: decodeURIComponent(ado[3]) };
  return undefined;
}

/** Start command for a local preview, from the package manager and the dev script. */
export function detectLocal(repo: string): NonNullable<AlfredConfig["envs"]["local"]> | undefined {
  if (!existsSync(join(repo, "package.json"))) return undefined;
  const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
  const pm = existsSync(join(repo, "pnpm-lock.yaml")) ? "pnpm" : existsSync(join(repo, "yarn.lock")) ? "yarn" : existsSync(join(repo, "bun.lockb")) ? "bun" : "npm";
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const start = deps.next ? `${pm} exec next dev --port $PORT` : deps.vite ? `${pm} exec vite --port $PORT --strictPort` : pkg.scripts?.dev ? `${pm} run dev` : `${pm} start`;
  return { install: pm === "npm" ? "npm ci" : `${pm} install --frozen-lockfile`, start, ready: "/" };
}

const ENV_VARS: Record<string, string[]> = {
  jira: ["JIRA_BASE_URL=https://your-site.atlassian.net", "JIRA_EMAIL=", "JIRA_API_TOKEN="],
  "azure-boards": ["AZURE_DEVOPS_TOKEN=   # PAT: Work Items read & write (+ Code read & write for Azure Repos)"],
  "github-issues": ["GITHUB_TOKEN=   # issues read & write"],
  linear: ["LINEAR_API_KEY="],
  github: ["GITHUB_TOKEN=   # contents read, pull requests read & write (or log in with the gh CLI)"],
  "azure-repos": ["AZURE_DEVOPS_TOKEN="],
  vercel: ["VERCEL_TOKEN="],
  netlify: ["NETLIFY_TOKEN="],
  "cloudflare-pages": ["CLOUDFLARE_API_TOKEN=   # Pages: read"],
};

export async function init(repo: string, argv: string[]) {
  const dir = join(repo, ".alfred");
  const opt = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  if (existsSync(join(dir, "alfred.yaml")) && !argv.includes("--force")) throw new Error(`${dir}/alfred.yaml already exists (use --force to overwrite)`);
  if (!sh("git rev-parse --is-inside-work-tree", repo)) throw new Error(`${repo} is not a git repository`);

  const rl = argv.includes("--yes") || !process.stdin.isTTY ? undefined : createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q: string, fallback?: string) => (rl ? (await rl.question(`${q}${fallback ? ` [${fallback}]` : ""}: `)).trim() || fallback : fallback);

  const codeHost = detectRemote(sh("git remote get-url origin", repo));
  if (!codeHost) throw new Error("Could not tell the code host from `git remote get-url origin` (GitHub and Azure Repos are supported)");
  const baseBranch = sh("git symbolic-ref --short refs/remotes/origin/HEAD", repo).replace(/^origin\//, "") || "main";
  const local = detectLocal(repo);
  console.log(`Repo: ${codeHost.type} ${codeHost.repo} · base branch ${baseBranch}${local ? ` · local start: ${local.start}` : ""}`);

  const tracker = (opt("--tracker") ?? (await ask("Tracker (jira, azure-boards, github-issues, linear)", codeHost.type === "azure-repos" ? "azure-boards" : "jira")))!;
  const trackerCfg: any = { type: tracker, states: { ready: "Ready for QA", passed: "Done", failed: "In Progress" } };
  if (tracker === "jira") trackerCfg.project = opt("--project") ?? (await ask("Jira project key", "QA"));
  if (tracker === "azure-boards") Object.assign(trackerCfg, { org: codeHost.org ?? (await ask("Azure DevOps organisation")), project: opt("--project") ?? codeHost.project ?? (await ask("Azure DevOps project")), states: { ready: "Ready for QA", passed: "Closed", failed: "Active" } });
  if (tracker === "github-issues") Object.assign(trackerCfg, { repo: codeHost.type === "github" ? codeHost.repo : await ask("GitHub repo for issues (owner/name)"), states: { ready: "ready-for-qa", passed: "qa-passed", failed: "qa-failed" } });
  if (tracker === "linear") trackerCfg.team = opt("--team") ?? (await ask("Linear team key", "ENG"));

  const provider = (opt("--provider") ?? (await ask("Test environments (static = fixed staging/QA URLs, local = build each PR here, vercel/netlify/cloudflare-pages = PR previews)", "static")))!;
  const envs: any = { mode: ["static", "local"].includes(provider) ? "shared" : "per-pr", provider };
  if (provider !== "local") envs.base = opt("--base") ?? (await ask("Base env URL (the product as it is, e.g. staging)", "https://staging.example.com"));
  if (provider === "static") envs.head = opt("--head") ?? (await ask("QA env URL (runs the changes under test)", "https://qa.example.com"));
  if (provider === "static") envs.version = "none";
  if (provider === "local") envs.local = local ?? { start: "npm run dev", ready: "/" };
  if (provider === "vercel") envs.vercel = { projectId: await ask("Vercel project id", "prj_…") };
  if (provider === "netlify") envs.netlify = { siteId: await ask("Netlify site id") };
  if (provider === "cloudflare-pages") envs.cloudflare = { accountId: await ask("Cloudflare account id"), project: await ask("Cloudflare Pages project name") };
  rl?.close();

  const config: AlfredConfig = {
    app: { name: sh("basename `git rev-parse --show-toplevel`", repo) || "app", baseBranch },
    envs,
    auth: { loginPath: "/login", email: 'input[type="email"]', password: 'input[type="password"]', submit: "Sign in", success: "/" },
    accounts: { user: { email: "qa-user@example.com", passwordEnv: "ALFRED_USER_PASSWORD" } },
    tracker: trackerCfg,
    codeHost,
    notify: [{ type: "tracker" }],
    schedule: { at: "23:00", hours: 6, skipMissed: true },
  };
  const errors = configErrors(config);
  if (errors.length) throw new Error(`The answers make an invalid config:\n- ${errors.join("\n- ")}`);

  mkdirSync(join(dir, "scenarios"), { recursive: true });
  const header = "# Alfred QA for this repo. Edit freely; `alfred doctor` checks it. Secrets go in .alfred/.env (gitignored).\n# auth/accounts: how Alfred logs in to the app as a test user (remove both if the app has no login).\n";
  writeFileSync(join(dir, "alfred.yaml"), header + stringify(config));
  writeFileSync(join(dir, "package.json"), '{ "private": true, "type": "module" }\n'); // .alfred/actions.ts loads as ESM
  const vars = [...new Set([...(ENV_VARS[tracker] ?? []), ...(ENV_VARS[codeHost.type] ?? []), ...(ENV_VARS[provider] ?? []), "ALFRED_API_KEY=   # OpenAI-compatible model endpoint key", "# ALFRED_BASE_URL=", "# ALFRED_MODEL=", "ALFRED_USER_PASSWORD=   # the test account's password"])];
  writeFileSync(join(dir, ".env.example"), `${vars.join("\n")}\n`);
  const gitignore = join(repo, ".gitignore");
  const ignored = existsSync(gitignore) ? readFileSync(gitignore, "utf8") : "";
  if (!ignored.includes(".alfred/runs")) appendFileSync(gitignore, "\n# Alfred QA: local state and secrets\n.alfred/runs/\n.alfred/.omega/\n.alfred/.env\n");

  console.log(`\nWrote ${dir}/alfred.yaml. Next:
  1. cp .alfred/.env.example .alfred/.env and fill it in
  2. review .alfred/alfred.yaml (login form selectors, test accounts, ${tracker} states)
  3. alfred doctor     check every connection
  4. alfred map        generate the product map from the code and the running app
  5. alfred onboard    write and validate the first test scenarios
  6. alfred schedule install   run every night`);
}
