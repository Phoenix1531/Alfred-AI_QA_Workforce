// alfred doctor — read-only check of everything alfred.yaml names: config, tracker, code host, environments,
// test logins, quality gate, notifiers, the model, the product map and the scenarios. One line per check.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { platform } from "../adapters/index.js";
import { loadProject } from "../config.js";
import { open } from "../qa/actions.js";
import { validateScenario } from "../qa/runner.js";

export async function doctor(dir: string) {
  let ok = true;
  const line = async (label: string, check: () => Promise<string>) => {
    try {
      console.log(`✓ ${label}: ${await check()}`);
    } catch (e) {
      ok = false;
      console.log(`✗ ${label}: ${(e as Error).message.split("\n").join("\n    ")}`);
    }
  };

  let loaded: Awaited<ReturnType<typeof loadProject>> | undefined;
  await line("alfred.yaml", async () => {
    loaded = await loadProject(dir);
    return `${loaded.config.app.name} · ${loaded.config.tracker.type} · ${loaded.config.codeHost.type} · ${loaded.config.envs.provider} envs (${loaded.config.envs.mode})`;
  });
  if (!loaded) return false;
  const { project, config, scenarios } = loaded;
  const p = platform(project);

  await line("tracker", () => p.tracker.check());
  await line("code host", () => p.codeHost.check());
  await line("environments", () => p.envs.check());
  if (p.quality) await line("quality gate", () => p.quality!.check());
  for (const n of p.notifiers) await line(`report → ${n.name}`, () => n.check());

  await line("model", async () => {
    const base = process.env.ALFRED_BASE_URL ?? "https://router.weaveos.com/v1";
    if (!process.env.ALFRED_API_KEY) throw new Error("ALFRED_API_KEY is not set");
    const res = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${process.env.ALFRED_API_KEY}` } });
    if (!res.ok) throw new Error(`${base}/models answered ${res.status}`);
    return `${base} (${process.env.ALFRED_MODEL ?? "default model"})`;
  });

  // Logging in proves the auth selectors and each account's password without touching any data.
  if (config.envs.base && config.auth) {
    for (const [role, account] of Object.entries(project.accounts)) {
      await line(`login as ${role}`, async () => {
        if (!account.password) throw new Error(`no password (set ${config.accounts?.[role]?.passwordEnv ?? "password"})`);
        const browser = await chromium.launch();
        try {
          const page = await (await browser.newContext({ baseURL: config.envs.base })).newPage();
          await open(page, config.auth!.loginPath);
          await page.locator(config.auth!.email).fill(account.email);
          await page.locator(config.auth!.password).fill(account.password);
          await page.getByRole("button", { name: config.auth!.submit }).click();
          await page.waitForURL(`**${config.auth!.success}`, { timeout: 15_000 });
          return `${account.email} reaches ${config.auth!.success} on ${config.envs.base}`;
        } finally {
          await browser.close();
        }
      });
    }
  }

  await line("product map", async () => {
    if (!existsSync(join(dir, "product-map.yaml"))) throw new Error("missing: run `alfred map`");
    return "present";
  });
  await line("scenarios", async () => {
    if (!scenarios.length) throw new Error("none yet: run `alfred onboard`");
    scenarios.forEach((s) => validateScenario(s, project.actions));
    return `${scenarios.length} valid (${Object.keys(project.actions.run).length} steps available)`;
  });

  console.log(ok ? "\nAll good: Alfred is ready for tonight." : "\nFix the ✗ lines above, then run alfred doctor again.");
  return ok;
}
