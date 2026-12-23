// alfred map — generates .alfred/product-map.yaml, the product knowledge every agent works from:
// features → flows → routes/components → business rules → scenarios. An Omega workflow, checkpointed like a night:
//   scan_repo (routes, API handlers, data models, README) → explore_app (Playwright crawl of the base env, logged in
//   as each test account) → mapper (agent: features, flows, rules, each with its sources) → write_map (validate,
//   check every route answers, link existing scenarios, write). A human reviews the result.
//   flags: --no-explore  --max-pages N (default 20 per role)  --force (overwrite an existing product-map.yaml)
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentStep, defineWorkflow, inputStep, outputStep, tool, toolStep, workflowEdge } from "@future-agi/omega-core";
import { chromium, type Page } from "playwright";
import { stringify } from "yaml";
import { MODEL_ID, model, parseJsonAnswer } from "../agents/index.js";
import { loadProject, type Project } from "../config.js";
import { runDurable } from "../durable.js";
import { open } from "../qa/actions.js";

const anyObject = { type: "object", additionalProperties: true };
const BUDGET = { models: 12_000, handlers: 40_000, readme: 4_000, components: 250 };

export type Route = { path: string; file: string; kind: "page" | "api" };

/** Routes and API handlers found by framework conventions and common routing calls. */
export function findRoutes(repo: string, files: string[]): Route[] {
  const routes: Route[] = [];
  const toPath = (segs: string[]) => `/${segs.filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith("@")).map((s) => s.replace(/^\[\.{3}(.+)\]$/, "*$1").replace(/^\[(.+)\]$/, ":$1")).join("/")}`;
  for (const f of files) {
    const app = f.match(/(?:^|\/)app\/(?:(.*)\/)?(page|route)\.[jt]sx?$/);
    if (app) routes.push({ path: toPath((app[1] ?? "").split("/")), file: f, kind: app[2] === "route" ? "api" : "page" });
    const pages = f.match(/(?:^|\/)pages\/(.+)\.[jt]sx?$/);
    if (pages && !/(^|\/)_(app|document|error)$/.test(pages[1])) {
      const segs = pages[1].split("/");
      if (segs.at(-1) === "index") segs.pop();
      routes.push({ path: toPath(segs), file: f, kind: segs[0] === "api" ? "api" : "page" });
    }
  }
  const patterns: [RegExp, "page" | "api", RegExp][] = [
    [/<Route[^>]*\bpath=["']([^"']+)/g, "page", /\.[jt]sx$/],
    [/\bpath:\s*["'](\/[^"']*)/g, "page", /(router|routes)\.[jt]sx?$/],
    [/\b(?:app|router|server)\.(?:get|post|put|patch|delete)\(\s*["'](\/[^"']*)/g, "api", /\.[cm]?[jt]s$/],
    [/\bpath\(\s*r?["']([^"']*)/g, "page", /urls\.py$/],
    [/^\s*(?:get|post|put|patch|delete|resources?)\s+["':]([\w/]+)/gm, "page", /config\/routes\.rb$/],
    [/^\s*(\w+):\s*(?:public|protected|admin)Procedure/gm, "api", /\.[jt]s$/],
  ];
  for (const f of files.filter((f) => !/node_modules|\.test\.|\.spec\.|__tests__/.test(f))) {
    const fitting = patterns.filter(([, , file]) => file.test(f));
    if (!fitting.length) continue;
    const text = readFileSync(join(repo, f), "utf8");
    for (const [re, kind] of fitting) for (const m of text.matchAll(re)) routes.push({ path: m[1].startsWith("/") || kind === "api" ? m[1] : `/${m[1]}`, file: f, kind });
  }
  return [...new Map(routes.map((r) => [`${r.kind} ${r.path} ${r.file}`, r])).values()];
}

/** What the code says: routes, data models, components, dependencies and the README. */
export function scanRepo(repo: string) {
  const files = execSync("git ls-files", { cwd: repo, encoding: "utf8" }).split("\n").filter((f) => f && !f.startsWith(".alfred/"));
  let budget = BUDGET.models;
  const models = files
    .filter((f) => /(schema\.(prisma|[jt]s)$|(^|\/)models?(\.py|\/)|\.entity\.ts$|(^|\/)db\/.*\.[jt]s$)/.test(f))
    .map((f) => {
      const excerpt = readFileSync(join(repo, f), "utf8").slice(0, Math.max(0, Math.min(3000, budget)));
      budget -= excerpt.length;
      return { file: f, excerpt };
    })
    .filter((m) => m.excerpt);
  // Business rules (limits, refunds, permissions, duplicates) live in the API handlers, not in route names.
  const routes = findRoutes(repo, files);
  let handlerBudget = BUDGET.handlers;
  const handlers = [...new Set(routes.filter((r) => r.kind === "api").map((r) => r.file))]
    .map((f) => {
      const excerpt = readFileSync(join(repo, f), "utf8").slice(0, Math.max(0, Math.min(8000, handlerBudget)));
      handlerBudget -= excerpt.length;
      return { file: f, excerpt };
    })
    .filter((h) => h.excerpt);
  const readme = files.find((f) => /^readme\.md$/i.test(f));
  const pkg = existsSync(join(repo, "package.json")) ? JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) : undefined;
  return {
    routes,
    handlers,
    models,
    components: files.filter((f) => /(components?|views?|screens?)\/.+\.(tsx|jsx|vue|svelte)$/.test(f)).slice(0, BUDGET.components),
    dependencies: pkg ? Object.keys({ ...pkg.dependencies }).slice(0, 60) : [],
    readme: readme ? readFileSync(join(repo, readme), "utf8").slice(0, BUDGET.readme) : "",
    tests: files.filter((f) => /\.(test|spec)\.[jt]sx?$|(^|\/)tests?\//.test(f)).slice(0, 50),
  };
}

type PageInfo = { path: string; title: string; headings: string[]; buttons: string[]; fields: string[]; links: string[] };

async function describePage(page: Page): Promise<Omit<PageInfo, "path">> {
  return page.evaluate(() => {
    const txt = (els: Element[]) => [...new Set(els.map((e) => (e.textContent ?? "").trim().replace(/\s+/g, " ")).filter((t) => t && t.length < 80))].slice(0, 25);
    const fields = [...document.querySelectorAll("input,select,textarea")].map((e) => {
      const el = e as HTMLInputElement;
      const label = el.labels?.[0]?.textContent?.trim();
      return label || el.placeholder || el.getAttribute("aria-label") || el.name || el.type;
    });
    return {
      title: document.title,
      headings: txt([...document.querySelectorAll("h1,h2,h3")]),
      buttons: txt([...document.querySelectorAll("button,[role=button],input[type=submit]")]),
      fields: [...new Set(fields.filter(Boolean) as string[])].slice(0, 25),
      links: [...new Set([...document.querySelectorAll("a[href]")].map((a) => new URL((a as HTMLAnchorElement).href, location.href)).filter((u) => u.origin === location.origin).map((u) => u.pathname))].slice(0, 40),
    };
  });
}

/** Crawls the base env (same-origin links, breadth first) anonymously and as each test account. */
export async function exploreApp(project: Project, maxPages: number) {
  const base = project.config.envs.base;
  if (!base) return { note: "no base URL (local provider): app not explored", roles: {} };
  const roles: Record<string, PageInfo[]> = {};
  const browser = await chromium.launch();
  try {
    for (const role of ["anonymous", ...Object.keys(project.accounts)]) {
      const page = await (await browser.newContext({ baseURL: base })).newPage();
      const start = role === "anonymous" ? "/" : project.auth!.success;
      if (role !== "anonymous") {
        const a = project.accounts[role];
        await open(page, project.auth!.loginPath);
        await page.locator(project.auth!.email).fill(a.email);
        await page.locator(project.auth!.password).fill(a.password);
        await page.getByRole("button", { name: project.auth!.submit }).click();
        await page.waitForURL(`**${project.auth!.success}`, { timeout: 15_000 }).catch(() => {});
      }
      const seen = new Set<string>();
      const queue = [start];
      roles[role] = [];
      while (queue.length && roles[role].length < maxPages) {
        const path = queue.shift()!;
        // Never follow sign-out (it would end the session) or obviously destructive links.
        if (seen.has(path) || /log-?out|sign-?out|delete|remove|destroy/i.test(path)) continue;
        seen.add(path);
        const ok = await open(page, path).then(() => true, () => false);
        if (!ok) continue;
        const info = await describePage(page).catch(() => undefined);
        if (!info) continue;
        roles[role].push({ path, ...info });
        queue.push(...info.links.filter((l) => !seen.has(l)));
      }
    }
  } finally {
    await browser.close();
  }
  return { base, roles };
}

const mapper = {
  id: "product-mapper",
  name: "Product Mapper",
  model: MODEL_ID,
  instructions: `You are Alfred's Product Mapper, a senior QA lead learning a product for the first time.
You receive what the code shows (routes, API handler code, data models, components, README) and what the running app
shows (pages per role with headings, buttons, form fields). Write the product map QA will work from.
Use only this evidence; never invent features or rules. Group routes into user-facing features (5–15 for a typical app),
describe the main user flows step by step in plain words, and list business rules only where the code or UI shows them
(validation, limits, permissions, prices, refunds, time windows, duplicates, state changes). Read the handler code for
rules: they are what a change most often breaks, so they matter more than page names. Every feature and flow lists its sources (file paths or page paths).
Ids are short kebab-case. Reply with one JSON object only: no prose, no markdown fences.
Shape:
{
  "summary": string,  // what the product is, one sentence
  "features": { "<id>": { "summary": string, "routes": string[], "components": string[], "flows": string[], "rules": string[], "sources": string[] } },
  "flows": { "<id>": { "title": string, "roles": string[], "steps": string[], "sources": string[] } },
  "rules": { "<id>": string }
}`,
};

export function buildMapWorkflow(project: Project, outDir: string, opts: { explore: boolean; maxPages: number; force: boolean }) {
  const scan = tool({
    name: "scan_repo",
    description: "Finds routes, API handlers, data models, components and the README in the product's repo.",
    inputSchema: anyObject,
    execute: () => {
      const repo = scanRepo(project.repo);
      writeFileSync(join(outDir, "scan.json"), JSON.stringify(repo, null, 2));
      return JSON.parse(JSON.stringify(repo));
    },
  });

  const explore = tool({
    name: "explore_app",
    description: "Crawls the running app as each test account and records its pages, buttons and form fields.",
    inputSchema: anyObject,
    execute: async (repo: any) => {
      const app = opts.explore ? await exploreApp(project, opts.maxPages) : { note: "--no-explore", roles: {} };
      writeFileSync(join(outDir, "explore.json"), JSON.stringify(app, null, 2));
      return JSON.parse(JSON.stringify({ app: project.config.app.name, code: repo, running: app }));
    },
  });

  const write = tool({
    name: "write_map",
    description: "Validates the map, checks that every route answers, links existing scenarios and writes product-map.yaml.",
    inputSchema: anyObject,
    execute: async (answer: any) => {
      const map = parseJsonAnswer(answer.content);
      const problems: string[] = [];
      const features: Record<string, any> = map.features ?? {};
      const flows: Record<string, any> = map.flows ?? {};
      const rules: Record<string, string> = map.rules ?? {};
      if (!Object.keys(features).length) throw new Error("The mapper returned no features");
      for (const [id, f] of Object.entries(features)) {
        if (!f.sources?.length) problems.push(`feature ${id} has no sources`);
        f.flows = (f.flows ?? []).filter((x: string) => flows[x] || void problems.push(`feature ${id} names unknown flow ${x}`));
        f.rules = (f.rules ?? []).filter((x: string) => rules[x] || void problems.push(`feature ${id} names unknown rule ${x}`));
      }
      // Routes must exist on the running app: a page that 404s was a guess, not evidence.
      const base = project.config.envs.base;
      const missing: string[] = [];
      if (base && opts.explore) {
        for (const r of [...new Set(Object.values(features).flatMap((f: any) => f.routes ?? []))] as string[]) {
          if (!r.startsWith("/") || /[:*[]/.test(r)) continue;
          const res = await fetch(new URL(r, base), { redirect: "manual" }).catch(() => undefined);
          if (!res || res.status === 404) missing.push(r);
        }
      }
      for (const [id, f] of Object.entries(features)) f.routes = (f.routes ?? []).filter((r: string) => !missing.includes(r));
      // Existing scenarios join the feature they declare.
      const { loadScenarios } = await import("../config.js");
      for (const s of loadScenarios(project.dir)) if (features[s.feature]) (features[s.feature].scenarios ??= []).push(s.id);
      for (const f of Object.values(features)) f.scenarios ??= [];

      const file = existsSync(join(project.dir, "product-map.yaml")) && !opts.force ? "product-map.draft.yaml" : "product-map.yaml";
      const header = `# ${project.config.app.name} product map, generated by \`alfred map\` on ${new Date().toISOString().slice(0, 10)}${map.summary ? `: ${map.summary}` : ""}\n# features → flows → routes/components → rules → scenarios. Review it: every entry lists its sources. Agents get this file as context.\n`;
      writeFileSync(join(project.dir, file), header + stringify({ features, flows, rules }));
      const result = { file: join(project.dir, file), features: Object.keys(features).length, flows: Object.keys(flows).length, rules: Object.keys(rules).length, droppedRoutes: missing, problems };
      writeFileSync(join(outDir, "map-result.json"), JSON.stringify(result, null, 2));
      return result;
    },
  });

  return defineWorkflow({
    id: "alfred-product-map",
    name: "Alfred product map",
    steps: [inputStep("input"), toolStep("scan_repo", scan), toolStep("explore_app", explore, { config: { timeout: 900_000 } }), agentStep("mapper", mapper), toolStep("write_map", write), outputStep("final")],
    edges: [workflowEdge("input", "scan_repo"), workflowEdge("scan_repo", "explore_app"), workflowEdge("explore_app", "mapper"), workflowEdge("mapper", "write_map"), workflowEdge("write_map", "final")],
  });
}

export async function generateProductMap(dir: string, argv: string[]) {
  const { project } = await loadProject(dir);
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = join(dir, "runs", `map-${stamp}`);
  mkdirSync(outDir, { recursive: true });
  const opts = { explore: !argv.includes("--no-explore"), maxPages: Number(argv[argv.indexOf("--max-pages") + 1]) || 20, force: argv.includes("--force") };
  console.log(`Mapping ${project.name}: scanning the repo${opts.explore ? ` and exploring ${project.config.envs.base}` : ""} (takes a few minutes)…`);
  const out: any = await runDurable(buildMapWorkflow(project, outDir, opts), { app: project.name }, `map-${stamp}`, "map", [model()]);
  const r = out.output?.content;
  if (!r?.file) throw new Error(`Mapping ended ${out.status}: ${JSON.stringify(out.output ?? {}).slice(0, 300)}`);
  console.log(`\nWrote ${r.file}: ${r.features} features, ${r.flows} flows, ${r.rules} rules.`);
  if (r.droppedRoutes.length) console.log(`Dropped routes that do not exist on the app: ${r.droppedRoutes.join(", ")}`);
  if (r.problems.length) console.log(`Check by hand:\n- ${r.problems.join("\n- ")}`);
  console.log("Review it, then run `alfred onboard` to write the first scenarios.");
}
