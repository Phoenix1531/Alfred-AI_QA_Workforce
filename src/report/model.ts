// One night as plain data for the report themes: tickets, bugs with their evidence, Sonar gates, Tirion's tests.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Outcome = "passed" | "failed" | "needs-review" | "no-pr" | "not-deployed" | "error";

export type Scenario = { id: string; title: string; base: string; head: string; verdict: string; reason?: string; failure?: any };

export type Bug = {
  key: string;
  url: string;
  created: boolean;
  ticket: string;
  pr?: number;
  scenario: string;
  verdict: string;
  title: string;
  severity: string;
  impact?: string;
  cause?: string;
  steps: string[];
  failure?: { step: number; message: string; expected?: unknown; actual?: unknown };
  screenshot?: string; // data: URI, QA at the failing step
  baseScreenshot?: string; // data: URI, staging at the same step
  shas?: { base: string; head: string };
  at: string; // when the lap that found it finished
};

export type Ticket = {
  key: string;
  summary: string;
  url: string;
  pr?: { number: number; url: string };
  outcome: Outcome;
  started: boolean;
  ms: number;
  finishedAt: string;
  change?: string;
  scenarios: Scenario[];
  bugs: Bug[];
  sonar?: { status: string; url: string; issues: any[]; failedConditions: any[] } | null;
  omegaRun?: string;
  error?: string;
};

export type Model = {
  id: string;
  target: string;
  started: string;
  finished: string;
  tickets: Ticket[];
  bugs: Bug[];
  suite: { ticket: string; status: string; scenarios: string[]; branch?: string; pr?: string; reason?: string }[];
  history: { date: string; tested: number; done: number; bugs: number }[];
  resumes: string[]; // times the night was restarted after an interruption
};

const read = (path: string) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined);
const dataUri = (path?: string) =>
  path && existsSync(path) ? `data:image/png;base64,${readFileSync(path).toString("base64")}` : undefined;

export function buildModel(night: any, nightDir: string): Model {
  let clock = new Date(night.started).getTime();
  const tickets: Ticket[] = night.laps.map((l: any) => {
    clock += l.ms ?? 0;
    const dir = join(nightDir, l.ticket);
    const results = read(join(dir, "results.json"));
    const plan = read(join(dir, "plan.json"));
    const investigation = read(join(dir, "investigation.json")) ?? l.investigation ?? {};
    const full = new Map<string, any>((results?.comparison ?? []).map((c: any) => [c.id, c]));
    const reason = (id: string) => plan?.selected?.find((s: any) => s.id === id)?.reason;
    const finishedAt = new Date(clock).toISOString();
    const site = l.url ? new URL(l.url).origin : "";
    const bugs: Bug[] = (l.bugs ?? []).map((b: any) => {
      const c = full.get(b.scenario) ?? {};
      const f = investigation.findings?.find((x: any) => x.id === b.scenario) ?? {};
      return {
        key: b.key,
        url: `${site}/browse/${b.key}`,
        created: b.created !== false,
        ticket: l.ticket,
        pr: l.pr?.number,
        scenario: b.scenario,
        verdict: b.verdict,
        title: b.title ?? f.title ?? c.title,
        severity: b.severity ?? f.severity ?? "major",
        impact: f.impact,
        cause: f.suspectedCause,
        steps: c.steps ?? [],
        failure: c.failure,
        screenshot: dataUri(c.screenshot),
        baseScreenshot: dataUri(
          results?.results?.base?.find((r: any) => r.id === b.scenario)?.steps?.[(c.failure?.step ?? 1) - 1]?.screenshot,
        ),
        shas: results?.shas,
        at: finishedAt,
      };
    });
    return {
      key: l.ticket,
      summary: l.summary,
      url: l.url,
      pr: l.pr,
      outcome: l.outcome,
      started: !["no-pr", "not-deployed"].includes(l.outcome),
      ms: l.ms ?? 0,
      finishedAt,
      change: investigation.summary ?? read(join(dir, "change-context.json"))?.summary,
      scenarios: (l.comparison ?? []).map((c: any) => ({ ...c, reason: reason(c.id) })),
      bugs,
      sonar: l.sonar ?? read(join(dir, "sonar.json")),
      omegaRun: l.omegaRun,
      error: l.error,
    };
  });

  const runs = join(nightDir, "..");
  const history = readdirSync(runs)
    .filter((d) => d.startsWith("night-") && existsSync(join(runs, d, "night.json")))
    .sort()
    .slice(-6)
    .map((d) => {
      const n = read(join(runs, d, "night.json"));
      return {
        date: n.started,
        tested: n.laps.filter((l: any) => !["no-pr", "not-deployed"].includes(l.outcome)).length,
        done: n.laps.filter((l: any) => l.outcome === "passed").length,
        bugs: n.laps.flatMap((l: any) => l.bugs ?? []).filter((b: any) => b.created !== false).length,
      };
    });

  return {
    id: night.id,
    target: night.target,
    started: night.started,
    finished: night.finished,
    tickets,
    bugs: tickets.flatMap((t) => t.bugs),
    suite: night.suite ?? [],
    history,
    resumes: night.resumes ?? [],
  };
}

// Shared helpers for the themes.
export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const duration = (ms: number) => {
  const s = Math.round(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/** A Jira key as a link: underlined, the title on hover, opens the issue. */
export const jiraLink = (key: string, url: string, title?: string) =>
  `<a class="key" href="${esc(url)}" title="${esc(title ? `${key}: ${title}` : key)}" target="_blank" rel="noopener">${esc(key)}</a>`;

/** Link for any key in the night (ticket or bug), looked up by key. */
export function keyLinker(m: { tickets: { key: string; url: string; summary: string }[]; bugs: { key: string; url: string; title: string }[] }) {
  const all = new Map<string, [string, string]>();
  for (const t of m.tickets) all.set(t.key, [t.url, t.summary]);
  for (const b of m.bugs) all.set(b.key, [b.url, b.title]);
  return (key: string) => (all.has(key) ? jiraLink(key, ...all.get(key)!) : esc(key));
}

export const shortSha = (s?: string) => (s ?? "").slice(0, 7);
