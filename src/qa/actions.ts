import type { Page } from "playwright";

export type Project = {
  name: string;
  repo: string;
  github?: string;
  sonar?: string; // SonarQube project key
  // Hosted test envs (e.g. Railway): base = main, head = QA with the changes under test. reset = HTTP path.
  envs?: { base: string; head: string; reset: string };
  baseUrl: string;
  reset?: string;
  accounts: Record<string, { email: string; password: string }>;
};

export type Step = { action: string; [key: string]: any };

export type Ctx = { page: Page; project: Project; vars: Record<string, any> };

// An explicit expectation was not met: a defect candidate, unlike timeouts or env errors.
export class AssertionFailure extends Error {
  constructor(message: string, public expected: unknown, public actual: unknown) {
    super(message);
  }
}

type Booking = { id: number; name: string; time: string };

// Pages fetch data client-side over tRPC, so "loaded" means the network is idle. A page that never goes
// idle (e.g. a refetch loop) still counts as opened: its assertions then fail as a defect, not a timeout.
async function open(page: Page, path: string) {
  await page.goto(path, { waitUntil: "load" });
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
}

async function credits(page: Page): Promise<number> {
  await open(page, "/dashboard");
  const dd = page.locator("dt", { hasText: /^Credits$/ }).locator("xpath=following-sibling::dd");
  const text = (await dd.innerText()).trim();
  const n = Number(text);
  if (Number.isNaN(n)) throw new Error(`Credits are not a number: "${text}"`);
  return n;
}

function dashboardRow(page: Page, b: Booking) {
  return page.locator(".panel", { hasText: b.name }).filter({ hasText: b.time });
}

export const actions: Record<string, (ctx: Ctx, step: Step) => Promise<void>> = {
  async login({ page, project }, step) {
    const account = project.accounts[step.as];
    if (!account) throw new Error(`No test account for role "${step.as}"`);
    await open(page, "/login");
    await page.locator('input[type="email"]').fill(account.email);
    await page.locator('input[type="password"]').fill(account.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL("**/dashboard");
  },

  async goto({ page }, step) {
    await open(page, step.path);
  },

  async expectText({ page }, step) {
    const visible = await page
      .getByText(step.text)
      .first()
      .waitFor({ timeout: 5000 })
      .then(() => true, () => false);
    if (!visible) throw new AssertionFailure(`Text "${step.text}" is not visible`, step.text, null);
  },

  async readCredits(ctx, step) {
    ctx.vars[step.save] = await credits(ctx.page);
  },

  // Arrange step: books the latest open 1-credit class through the API, as the logged-in user.
  // Latest = always outside the free-cancellation window; fixed cost keeps credit maths simple.
  // shortcut: API instead of /schedule UI, because /schedule refetches forever on flexfit@335fe0c
  // (query key uses new Date() each render); switch to clicking "Book" once that page loads.
  async bookClass(ctx, step) {
    const { page } = ctx;
    const input = encodeURIComponent(JSON.stringify({ json: { from: new Date().toISOString() } }));
    const list = await page.request.get(`/api/trpc/classes.list?input=${input}`);
    if (!list.ok()) throw new Error(`classes.list failed: ${list.status()}`);
    const classes: any[] = (await list.json()).result.data.json;
    // Skip classes the member already holds (or one with the same name and time): the dashboard row must be unique,
    // and on an env without the duplicate-booking guard a second booking would otherwise be accepted.
    const mine = await page.request.get(`/api/trpc/bookings.mine?input=${encodeURIComponent(JSON.stringify({ json: {} }))}`);
    if (!mine.ok()) throw new Error(`bookings.mine failed: ${mine.status()}`);
    const held = new Set(((await mine.json()).result.data.json as any[]).flatMap((b) => [String(b.classId), `${b.className}|${b.startsAt}`]));
    const candidates = classes
      .filter((c) => c.creditCost === 1 && !c.full && !held.has(String(c.id)) && !held.has(`${c.name}|${c.startsAt}`))
      .reverse();
    let lastError = "no candidates";
    for (const c of candidates) {
      const res = await page.request.post("/api/trpc/bookings.book", { data: { json: { classId: c.id } } });
      if (res.ok()) {
        // Same formatter as FlexFit's formatDateTime, run in the browser so locale and timezone match the UI.
        const time = await page.evaluate(
          (iso) =>
            new Date(iso).toLocaleString("en-IN", {
              weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
            }),
          c.startsAt,
        );
        ctx.vars[step.save] = { id: c.id, name: c.name, time };
        return;
      }
      lastError = `${res.status()} ${(await res.text()).slice(0, 200)}`;
    }
    throw new Error(`No open 1-credit class accepted the booking (last: ${lastError})`);
  },

  async cancelBooking({ page, vars }, step) {
    const b: Booking = vars[step.booking];
    await open(page, "/dashboard");
    const row = dashboardRow(page, b);
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("bookings.cancel")),
      row.getByRole("button", { name: "Cancel" }).click(),
    ]);
    if (!res.ok()) throw new AssertionFailure("Cancel request was rejected", 200, res.status());
  },

  async expectBookingRejected({ page, vars }, step) {
    const b: Booking = vars[step.booking];
    const res = await page.request.post("/api/trpc/bookings.book", { data: { json: { classId: b.id } } });
    if (res.ok()) throw new AssertionFailure(`Booking "${b.name}" a second time should be rejected`, "rejected", `accepted (${res.status()})`);
  },

  async expectBookingStatus({ page, vars }, step) {
    await open(page, "/dashboard");
    const row = dashboardRow(page, vars[step.booking]);
    const status = (await row.locator("span").first().innerText()).trim().toLowerCase();
    if (status !== step.status) {
      throw new AssertionFailure(`Booking status should be "${step.status}"`, step.status, status);
    }
  },

  async expectCredits({ page, vars }, step) {
    const expected = vars[step.equals] + (step.plus ?? 0);
    const actual = await credits(page);
    if (actual !== expected) {
      throw new AssertionFailure(`Credits should be ${expected}`, expected, actual);
    }
  },

  // Schedule search (on /schedule). Assertions compare against what the page shows, never hard-coded data.
  async searchSchedule({ page }, step) {
    await page.getByLabel("Search classes").fill(step.query);
  },

  async readScheduleTotal({ page, vars }, step) {
    const line = await page.getByText(/upcoming classes/).first().innerText();
    const total = Number(line.match(/(\d{1,6}) upcoming classes/)?.[1]);
    if (Number.isNaN(total)) throw new Error(`No class count in "${line}"`);
    vars[step.save] = total;
  },

  async expectScheduleMatches({ page }, step) {
    const cards = await page.locator(".panel", { has: page.locator("h2") }).allInnerTexts();
    const q = String(step.query).trim().toLowerCase();
    const misses = cards.filter((c) => !c.toLowerCase().includes(q));
    if (!cards.length || misses.length) {
      throw new AssertionFailure(`Every listed class should match "${step.query}"`, "all match, at least one", `${cards.length} listed, ${misses.length} not matching`);
    }
  },

  async expectScheduleCount({ page, vars }, step) {
    const rows = await page.locator(".panel", { has: page.locator("h2") }).count();
    const actual = (await page.getByText(/upcoming classes/).first().innerText()).trim();
    // While searching the line reads "N of M upcoming classes"; otherwise just "N upcoming classes".
    const expected = / of /.test(actual) ? `${rows} of ${vars[step.total]} upcoming classes` : `${rows} upcoming classes`;
    if (actual !== expected) throw new AssertionFailure(`Count should read "${expected}"`, expected, actual);
  },
};

/** One human-readable line per step, used as reproduction steps in bug reports. */
export function stepText(s: Step): string {
  const plus = s.plus ? ` ${s.plus > 0 ? "+" : "−"} ${Math.abs(s.plus)}` : "";
  const text: Record<string, string> = {
    login: `Log in as the ${s.as} test account`,
    goto: `Open ${s.path}`,
    expectText: `Check that "${s.text}" is visible`,
    readCredits: `Note the membership credits on /dashboard (call it "${s.save}")`,
    bookClass: "Book an open 1-credit class that starts more than 12 hours from now",
    cancelBooking: "Cancel that booking from /dashboard",
    expectBookingRejected: "Book the same class again: it should be rejected",
    expectBookingStatus: `Check the booking's status is "${s.status}"`,
    expectCredits: `Check the credits equal "${s.equals}"${plus}`,
    searchSchedule: `Type "${s.query}" into the schedule's search box`,
    readScheduleTotal: `Note the number of upcoming classes (call it "${s.save}")`,
    expectScheduleMatches: `Check every listed class matches "${s.query}" by name, trainer or room`,
    expectScheduleCount: `Check the class count matches the list ("<listed> of ${s.total}" while searching)`,
  };
  return text[s.action] ?? `${s.action} ${JSON.stringify(s)}`;
}
