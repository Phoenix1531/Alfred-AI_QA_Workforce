// Alfred's setup for one product, read from the repo it tests: <repo>/.alfred/alfred.yaml (+ product-map.yaml,
// scenarios/, optional actions.ts). Secrets never live in the file: it names the env vars that hold them, and
// .alfred/.env (gitignored) or the environment provides them.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import { loadActions, type ActionSet } from "./qa/actions.js";
import type { Scenario } from "./qa/runner.js";

export type Reset = { post?: string; tokenEnv?: string; command?: string };
export type Version = { path?: string; field?: string; header?: string; meta?: string } | "none";

export type AlfredConfig = {
  app: { name: string; baseBranch?: string; testData?: string };
  envs: {
    // shared: one QA env runs every ticket's change at once; per-pr: each PR gets its own preview.
    mode: "shared" | "per-pr";
    provider: "static" | "local" | "vercel" | "netlify" | "cloudflare-pages";
    base?: string; // the current product (staging on the base branch)
    head?: string; // shared mode: the QA env with the changes under test
    version?: Version; // how a hosted env reports which commit it runs
    reset?: Reset;
    allowHosts?: string[];
    local?: { install?: string; prepare?: string; start: string; ready?: string; warm?: string[] };
    vercel?: { projectId: string; teamId?: string };
    netlify?: { siteId: string };
    cloudflare?: { accountId: string; project: string };
  };
  auth?: { loginPath: string; email: string; password: string; submit: string; success: string };
  accounts?: Record<string, { email: string; password?: string; passwordEnv?: string }>;
  tracker: {
    type: "jira" | "azure-boards" | "github-issues" | "linear";
    project?: string; // Jira project key, Azure DevOps project
    org?: string; // Azure DevOps organisation
    repo?: string; // GitHub Issues: owner/name
    team?: string; // Linear team key
    states: { ready: string; passed: string; failed: string };
    bugType?: string;
    labels?: string[];
  };
  codeHost: { type: "github" | "azure-repos"; repo: string; org?: string; project?: string };
  quality?: { type: "sonar"; project: string; blocking?: boolean };
  notify?: { type: "tracker" | "slack" | "teams"; webhookEnv?: string }[];
  reportUrl?: string;
  schedule?: { at?: string; hours?: number; skipMissed?: boolean };
  tirion?: { enabled?: boolean; max?: number };
};

export type Project = {
  name: string;
  dir: string; // the .alfred folder
  repo: string; // the product's git checkout
  baseUrl: string; // the env under test right now
  reset?: Reset;
  auth?: AlfredConfig["auth"];
  accounts: Record<string, { email: string; password: string }>;
  config: AlfredConfig;
  actions: ActionSet;
};

const ONE_OF = {
  "envs.mode": ["shared", "per-pr"],
  "envs.provider": ["static", "local", "vercel", "netlify", "cloudflare-pages"],
  "tracker.type": ["jira", "azure-boards", "github-issues", "linear"],
  "codeHost.type": ["github", "azure-repos"],
} as const;

/** Every problem in the config at once, so `alfred doctor` and a bad start say everything that is wrong. */
export function configErrors(c: any): string[] {
  const errors: string[] = [];
  const get = (path: string) => path.split(".").reduce((o, k) => o?.[k], c);
  const need = (...paths: string[]) => paths.forEach((p) => (get(p) === undefined || get(p) === "") && errors.push(`${p} is required`));
  need("app.name", "envs.mode", "envs.provider", "tracker.type", "tracker.states.ready", "tracker.states.passed", "tracker.states.failed", "codeHost.type", "codeHost.repo");
  for (const [path, allowed] of Object.entries(ONE_OF)) {
    const v = get(path);
    if (v !== undefined && !(allowed as readonly string[]).includes(v)) errors.push(`${path} must be one of ${allowed.join(", ")} (got "${v}")`);
  }
  const provider = get("envs.provider");
  if (["static", "vercel", "netlify", "cloudflare-pages"].includes(provider)) need("envs.base");
  if (provider === "static" && get("envs.mode") === "shared") need("envs.head");
  if (provider === "local") need("envs.local.start");
  if (provider === "vercel") need("envs.vercel.projectId");
  if (provider === "netlify") need("envs.netlify.siteId");
  if (provider === "cloudflare-pages") need("envs.cloudflare.accountId", "envs.cloudflare.project");
  if (provider !== "static" && provider !== "local" && get("envs.mode") === "shared") errors.push(`envs.mode must be per-pr with the ${provider} provider`);
  const tracker = get("tracker.type");
  if (tracker === "jira" || tracker === "azure-boards") need("tracker.project");
  if (tracker === "azure-boards") need("tracker.org");
  if (tracker === "github-issues") need("tracker.repo");
  if (tracker === "linear") need("tracker.team");
  if (get("codeHost.type") === "azure-repos") need("codeHost.org", "codeHost.project");
  if (c?.accounts && !c.auth) errors.push("auth (login form) is required when accounts are set");
  for (const [role, a] of Object.entries<any>(c?.accounts ?? {})) {
    if (!a?.email) errors.push(`accounts.${role}.email is required`);
    if (!a?.password && !a?.passwordEnv) errors.push(`accounts.${role} needs password or passwordEnv`);
  }
  return errors;
}

/** The .alfred folder: --dir if given, else the nearest one from the current directory up. */
export function findAlfredDir(start = process.cwd()): string {
  for (let d = resolve(start); ; d = dirname(d)) {
    if (existsSync(join(d, "alfred.yaml")) && d.endsWith(".alfred")) return d;
    if (existsSync(join(d, ".alfred", "alfred.yaml"))) return join(d, ".alfred");
    if (dirname(d) === d) throw new Error("No .alfred/alfred.yaml found here or above. Run `alfred init` in your repo first.");
  }
}

/** Hosts Alfred may test: local, named as a test env (staging.x, x-qa.y, deploy-preview-3--x), or allowed in config.
 *  Per-PR preview URLs are vouched for by their provider instead (it confirms the deployment is not production). */
export function testHost(url: string, allow: string[] = []) {
  const host = new URL(url).hostname;
  return ["localhost", "127.0.0.1"].includes(host) || /(^|[.-])(staging|qa|preview)[.-]/.test(host) || allow.some((a) => host === a || host.endsWith(`.${a}`));
}

export function readConfig(dir: string): AlfredConfig {
  const config = parse(readFileSync(join(dir, "alfred.yaml"), "utf8")) ?? {};
  const errors = configErrors(config);
  if (errors.length) throw new Error(`${join(dir, "alfred.yaml")} has problems:\n- ${errors.join("\n- ")}`);
  return config;
}

export function loadScenarios(dir: string): Scenario[] {
  const root = join(dir, "scenarios");
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".yaml"))
    .map((f) => parse(readFileSync(join(root, f), "utf8")) as Scenario);
}

/** Config, product checkout, test accounts, the merged step library and the scenarios for one .alfred folder. */
export async function loadProject(dir = findAlfredDir()) {
  dir = resolve(dir);
  const config = readConfig(dir);
  for (const url of [config.envs.base, config.envs.head].filter(Boolean) as string[]) {
    if (!testHost(url, config.envs.allowHosts)) throw new Error(`Refusing to test a host not named as a test environment: ${new URL(url).hostname} (add it to envs.allowHosts if it is one)`);
  }
  const accounts = Object.fromEntries(
    Object.entries(config.accounts ?? {}).map(([role, a]) => [role, { email: a.email, password: a.password ?? process.env[a.passwordEnv!] ?? "" }]),
  );
  const project: Project = {
    name: config.app.name,
    dir,
    repo: dirname(dir),
    baseUrl: config.envs.base ?? "http://localhost:3000",
    reset: config.envs.reset,
    auth: config.auth,
    accounts,
    config,
    actions: await loadActions(dir),
  };
  return { project, config, scenarios: loadScenarios(dir) };
}
