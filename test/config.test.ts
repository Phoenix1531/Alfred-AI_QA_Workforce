import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { configErrors, testHost } from "../src/config.ts";
import { detectRemote } from "../src/commands/init.ts";
import { findRoutes } from "../src/commands/map.ts";
import { parseJsonAnswer } from "../src/agents/index.ts";

const valid = {
  app: { name: "Shop" },
  envs: { mode: "shared", provider: "static", base: "https://staging.shop.dev", head: "https://qa.shop.dev" },
  tracker: { type: "jira", project: "SHOP", states: { ready: "Ready for QA", passed: "Done", failed: "In Progress" } },
  codeHost: { type: "github", repo: "acme/shop" },
};

test("a complete config has no errors", () => {
  assert.deepEqual(configErrors(valid), []);
});

test("config errors name every missing or wrong field at once", () => {
  const errors = configErrors({ ...valid, envs: { mode: "both", provider: "vercel" }, tracker: { type: "trello", states: {} } });
  assert.ok(errors.includes('envs.mode must be one of shared, per-pr (got "both")'));
  assert.ok(errors.includes('tracker.type must be one of jira, azure-boards, github-issues, linear (got "trello")'));
  assert.ok(errors.includes("envs.base is required"));
  assert.ok(errors.includes("envs.vercel.projectId is required"));
  assert.ok(errors.includes("tracker.states.ready is required"));
});

test("provider-specific fields are required", () => {
  const ado = { ...valid, tracker: { ...valid.tracker, type: "azure-boards", project: "Shop" }, codeHost: { type: "azure-repos", repo: "shop" } };
  assert.deepEqual(configErrors(ado).sort(), ["codeHost.org is required", "codeHost.project is required", "tracker.org is required"]);
});

test("accounts need a password source and a login form", () => {
  const errors = configErrors({ ...valid, accounts: { user: { email: "a@b.c" } } });
  assert.ok(errors.includes("auth (login form) is required when accounts are set"));
  assert.ok(errors.includes("accounts.user needs password or passwordEnv"));
});

test("only hosts named as test envs (or allowed) may be tested", () => {
  assert.ok(testHost("http://localhost:3000"));
  assert.ok(testHost("https://flexfit-qa.up.railway.app"));
  assert.ok(testHost("https://staging.shop.com"));
  assert.ok(testHost("https://deploy-preview-12--shop.netlify.app"));
  assert.ok(!testHost("https://shop.com"));
  assert.ok(!testHost("https://dev.to"));
  assert.ok(!testHost("https://quality.shop.com"));
  assert.ok(testHost("https://acceptance.shop.com", ["acceptance.shop.com"]));
});

test("init reads the code host from the git remote", () => {
  assert.deepEqual(detectRemote("git@github.com:acme/shop.git"), { type: "github", repo: "acme/shop" });
  assert.deepEqual(detectRemote("https://github.com/acme/shop"), { type: "github", repo: "acme/shop" });
  assert.deepEqual(detectRemote("https://acme@dev.azure.com/acme/Shop%20Web/_git/shop-web"), { type: "azure-repos", org: "acme", project: "Shop Web", repo: "shop-web" });
  assert.deepEqual(detectRemote("git@ssh.dev.azure.com:v3/acme/Shop/shop"), { type: "azure-repos", org: "acme", project: "Shop", repo: "shop" });
  assert.equal(detectRemote("https://gitlab.com/acme/shop.git"), undefined);
});

test("map finds Next.js app and pages routes by convention", () => {
  const files = ["src/app/page.tsx", "src/app/(auth)/login/page.tsx", "src/app/orders/[id]/page.tsx", "src/app/api/orders/route.ts", "pages/about.tsx", "pages/_app.tsx", "pages/api/health.ts", "pages/blog/index.tsx"];
  const repo = mkdtempSync(join(tmpdir(), "alfred-routes-"));
  for (const f of [...files, "src/server/orders.ts"]) {
    mkdirSync(dirname(join(repo, f)), { recursive: true });
    writeFileSync(join(repo, f), f.endsWith("orders.ts") ? 'router.get("/api/v2/orders", h); app.post("/api/v2/orders", h);' : "");
  }
  const routes = findRoutes(repo, [...files, "src/server/orders.ts"]).map((r) => `${r.kind} ${r.path}`);
  assert.deepEqual(routes.sort(), ["api /api/health", "api /api/orders", "api /api/v2/orders", "page /", "page /about", "page /blog", "page /login", "page /orders/:id"].sort());
});

test("agent JSON with prose around it and a bad escape still parses", () => {
  assert.deepEqual(parseJsonAnswer(String.raw`Here you go: {"cause":"regex \d+ changed","ok":true} thanks`), { cause: String.raw`regex \d+ changed`, ok: true });
  assert.throws(() => parseJsonAnswer("no json here"), /did not return JSON/);
});
