// The steps a scenario can use. The core library works on any web app; a product adds its own steps in
// .alfred/actions.ts (export `actions`, optionally `describe`), which Alfred merges in. The QA Planner and Tirion
// only ever see this merged list, so AI-written scenarios can only combine steps that exist.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Locator, Page } from "playwright";
import type { Project } from "../config.js";

export type Step = { action: string; [key: string]: any };

export type Ctx = {
  page: Page;
  project: Project;
  vars: Record<string, any>;
  open: (path: string) => Promise<void>;
  // An expectation that was not met: return value to `throw` from a custom step.
  fail: (message: string, expected: unknown, actual: unknown) => AssertionFailure;
};

type Action = (ctx: Ctx, step: Step) => Promise<void>;
export type ActionSet = { run: Record<string, Action>; describe: Record<string, (s: Step) => string> };

// An explicit expectation was not met: a defect candidate, unlike timeouts or env errors.
export class AssertionFailure extends Error {
  constructor(message: string, public expected: unknown, public actual: unknown) {
    super(message);
  }
}

// Many apps fetch data client-side, so "loaded" means the network is idle. A page that never goes idle
// (e.g. a refetch loop) still counts as opened: its assertions then fail as a defect, not a timeout.
export async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
}

/** The elements a step points at: by role + name, label, placeholder, test id, text or CSS selector. */
function find(page: Page, s: Step): Locator {
  const exact = s.exact === true;
  const l = s.role
    ? page.getByRole(s.role, { name: s.name, exact })
    : s.label
      ? page.getByLabel(s.label, { exact })
      : s.placeholder
        ? page.getByPlaceholder(s.placeholder, { exact })
        : s.testId
          ? page.getByTestId(s.testId)
          : s.text
            ? page.getByText(s.text, { exact })
            : s.selector
              ? page.locator(s.selector)
              : undefined;
  if (!l) throw new Error(`Step ${s.action} needs role+name, label, placeholder, testId, text or selector`);
  return l;
}

/** The one element a step acts on: the first match, or the `nth`. */
const locate = (page: Page, s: Step) => (s.nth !== undefined ? find(page, s).nth(s.nth) : find(page, s).first());

const target = (s: Step) =>
  s.role ? `the "${s.name}" ${s.role}` : s.label ? `the "${s.label}" field` : s.placeholder ? `the "${s.placeholder}" field` : s.testId ? `[${s.testId}]` : s.text ? `"${s.text}"` : `${s.selector}`;

// A number or the value of a variable saved by an earlier step.
const value = (vars: Record<string, any>, v: unknown) => (typeof v === "string" && v in vars ? vars[v] : v);

const core: Record<string, Action> = {
  async login({ page, project, open }, step) {
    const account = project.accounts[step.as];
    if (!account) throw new Error(`No test account for role "${step.as}" (add it under accounts: in alfred.yaml)`);
    const auth = project.auth;
    if (!auth) throw new Error("alfred.yaml has no auth: section, so Alfred cannot log in");
    await open(auth.loginPath);
    await page.locator(auth.email).fill(account.email);
    await page.locator(auth.password).fill(account.password);
    await page.getByRole("button", { name: auth.submit }).click();
    await page.waitForURL(`**${auth.success}`);
  },
  async goto({ open }, step) {
    await open(step.path);
  },
  async click({ page }, step) {
    await locate(page, step).click();
  },
  async fill({ page, vars }, step) {
    await locate(page, step).fill(String(value(vars, step.value)));
  },
  async select({ page }, step) {
    await locate(page, step).selectOption(step.option);
  },
  async check({ page }, step) {
    await locate(page, step).setChecked(step.checked !== false);
  },
  async press({ page }, step) {
    await page.keyboard.press(step.key);
  },
  async waitFor({ page }, step) {
    if (step.ms) await page.waitForTimeout(step.ms);
    else await locate(page, step).waitFor({ timeout: step.timeout ?? 10_000 });
  },
  async expectText({ page, fail }, step) {
    const visible = await page.getByText(step.text).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
    if (!visible) throw fail(`Text "${step.text}" is not visible`, step.text, null);
  },
  async expectNoText({ page, fail }, step) {
    if (await page.getByText(step.text).first().isVisible()) throw fail(`Text "${step.text}" should not be visible`, null, step.text);
  },
  async expectUrl({ page, fail }, step) {
    const path = new URL(page.url()).pathname;
    if (!path.includes(step.path)) throw fail(`The page should be ${step.path}`, step.path, path);
  },
  async expectVisible({ page, fail }, step) {
    const ok = await locate(page, step).waitFor({ timeout: 5000 }).then(() => true, () => false);
    if (!ok) throw fail(`${target(step)} should be visible`, "visible", "not visible");
  },
  async expectHidden({ page, fail }, step) {
    if (await locate(page, step).isVisible()) throw fail(`${target(step)} should not be visible`, "hidden", "visible");
  },
  async expectCount({ page, vars, fail }, step) {
    const actual = await find(page, step).count();
    const expected = value(vars, step.equals);
    if (actual !== expected) throw fail(`There should be ${expected} of ${target(step)}`, expected, actual);
  },
  async expectValue({ page, vars, fail }, step) {
    const actual = await locate(page, step).inputValue();
    const expected = String(value(vars, step.equals));
    if (actual !== expected) throw fail(`${target(step)} should hold "${expected}"`, expected, actual);
  },
  // Saves a value shown on the page; `match` picks a regex group, `number: true` parses it.
  async readText({ page, vars }, step) {
    const text = (await locate(page, step).innerText()).trim();
    const picked = step.match ? text.match(new RegExp(step.match))?.[1] ?? text.match(new RegExp(step.match))?.[0] : text;
    if (picked === undefined) throw new Error(`"${step.match}" does not match "${text}"`);
    const v = step.number ? Number(picked.replace(/[^\d.-]/g, "")) : picked;
    if (step.number && Number.isNaN(v)) throw new Error(`Not a number: "${picked}"`);
    vars[step.save] = v;
  },
  // Compares a saved value: equals a number, text or another saved value, plus/minus an amount.
  async expectVar({ vars, fail }, step) {
    const base = value(vars, step.equals);
    const expected = typeof base === "number" ? base + (step.plus ?? 0) - (step.minus ?? 0) : base;
    const actual = vars[step.name];
    if (actual !== expected) throw fail(`"${step.name}" should be ${expected}`, expected, actual);
  },
  // An API call in the logged-in session, e.g. to arrange data; `status` asserts the response code.
  async request({ page, vars, fail }, step) {
    const res = await page.request.fetch(step.path, { method: step.method ?? "GET", data: step.body });
    if (step.status !== undefined && res.status() !== step.status) throw fail(`${step.method ?? "GET"} ${step.path} should answer ${step.status}`, step.status, res.status());
    if (step.save) vars[step.save] = await res.json().catch(() => res.text());
  },
};

const plusMinus = (s: Step) => (s.plus ? ` + ${s.plus}` : "") + (s.minus ? ` − ${s.minus}` : "");

const coreText: Record<string, (s: Step) => string> = {
  login: (s) => `Log in as the ${s.as} test account`,
  goto: (s) => `Open ${s.path}`,
  click: (s) => `Click ${target(s)}`,
  fill: (s) => `Type "${s.value}" into ${target(s)}`,
  select: (s) => `Choose "${s.option}" in ${target(s)}`,
  check: (s) => `${s.checked === false ? "Untick" : "Tick"} ${target(s)}`,
  press: (s) => `Press ${s.key}`,
  waitFor: (s) => (s.ms ? `Wait ${s.ms} ms` : `Wait for ${target(s)}`),
  expectText: (s) => `Check that "${s.text}" is visible`,
  expectNoText: (s) => `Check that "${s.text}" is not visible`,
  expectUrl: (s) => `Check the page is ${s.path}`,
  expectVisible: (s) => `Check ${target(s)} is visible`,
  expectHidden: (s) => `Check ${target(s)} is not visible`,
  expectCount: (s) => `Check there are ${s.equals} of ${target(s)}`,
  expectValue: (s) => `Check ${target(s)} holds "${s.equals}"`,
  readText: (s) => `Note ${target(s)} (call it "${s.save}")`,
  expectVar: (s) => `Check "${s.name}" equals ${s.equals}${plusMinus(s)}`,
  request: (s) => `Call ${s.method ?? "GET"} ${s.path}${s.status !== undefined ? ` (expect ${s.status})` : ""}`,
};

/** The core library plus the product's own steps from .alfred/actions.ts, if it has one. */
export async function loadActions(alfredDir?: string): Promise<ActionSet> {
  const set: ActionSet = { run: { ...core }, describe: { ...coreText } };
  const file = alfredDir && join(alfredDir, "actions.ts");
  if (file && existsSync(file)) {
    const mod = await import(pathToFileURL(file).href);
    Object.assign(set.run, mod.actions ?? {});
    Object.assign(set.describe, mod.describe ?? {});
  }
  return set;
}

/** One human-readable line per step, used as reproduction steps in bug reports. */
export function stepText(set: ActionSet, s: Step): string {
  return set.describe[s.action]?.(s) ?? `${s.action} ${JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => k !== "action")))}`;
}

const TARGET = "role+name | label | placeholder | testId | text | selector";

// The arguments of each core step, so AI-written scenarios use the right names.
const coreArgs: Record<string, string> = {
  login: "as: <role from accounts>",
  goto: "path",
  click: TARGET,
  fill: `${TARGET}, value`,
  select: `${TARGET}, option`,
  check: `${TARGET}, checked?: true|false`,
  press: "key",
  waitFor: `${TARGET} | ms`,
  expectText: "text",
  expectNoText: "text",
  expectUrl: "path",
  expectVisible: TARGET,
  expectHidden: TARGET,
  expectCount: `${TARGET}, equals: <number|var>`,
  expectValue: `${TARGET}, equals: <text|var>`,
  readText: `${TARGET}, save: <var>, match?: <regex>, number?: true`,
  expectVar: "name: <var>, equals: <number|text|var>, plus?, minus?",
  request: "path, method?, body?, status?, save?",
};

/** A product step's arguments, read from its describe(): every property it looks at. */
function argsOf(describe: ((s: Step) => string) | undefined, action: string) {
  if (!describe) return "";
  const used = new Set<string>();
  const probe = new Proxy({ action } as Step, { get: (t, k) => (k === "action" ? action : typeof k === "string" ? (used.add(k), `<${k}>`) : undefined) });
  try {
    describe(probe);
  } catch {}
  return [...used].join(", ");
}

/** The step list as the AI sees it: each step, its arguments and what it does. */
export function stepList(set: ActionSet) {
  return Object.keys(set.run)
    .map((a) => {
      const args = coreArgs[a] ?? argsOf(set.describe[a], a);
      const probe = new Proxy({ action: a } as Step, { get: (t, k) => (k === "action" ? a : typeof k === "string" ? `<${k}>` : undefined) });
      let text = "(product step)";
      try {
        text = set.describe[a]?.(probe) ?? text;
      } catch {}
      return `- ${a} { ${args} }: ${text}`;
    })
    .join("\n");
}
