// One night as plain data for the report themes: tickets, bugs with their evidence, Sonar gates, Tirion's tests.
import { createHash } from "node:crypto";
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
  component?: string; // "path#function" the failure points to
  // high: reproduced regression and the PR diff touches the named file; medium: reproduced, file not confirmed; low otherwise
  confidence: "high" | "medium" | "low";
  evidence?: { file: string; url: string; lines: string; added: number; removed: number };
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
  features: string[]; // product areas the change touches (from the Change Analyst, checked against the product profile)
  rules: string[];
  gaps: { criterion: string; proposedScenario?: string }[]; // acceptance criteria no existing scenario covers
  sonar?: { status: string; url: string; issues: any[]; failedConditions: any[] } | null;
  omegaRun?: string;
  resumed?: boolean; // continued from an Omega checkpoint after the run was interrupted
  error?: string;
};

/** How the team's tools name things; nights saved before this existed use the Jira/staging/QA defaults. */
export type Words = { app: string; tracker: string; ready: string; passed: string; failed: string; base: string; mode: "shared" | "per-pr" };

export type Model = {
  id: string;
  target: string;
  words: Words;
  started: string;
  finished: string;
  tickets: Ticket[];
  bugs: Bug[];
  suite: { ticket: string; key?: string; kind?: "coverage" | "bug"; bug?: string; status: string; scenarios: string[]; branch?: string; pr?: string; reason?: string }[];
  history: { date: string; tested: number; done: number; bugs: number }[];
  resumes: string[]; // times the night was restarted after an interruption
  dutyUntil?: string;
  // What went wrong with Alfred itself: logged problems plus what the results show (flaky tests, no Sonar analysis...)
  selfIssues: { at?: string; kind: string; key?: string; message: string }[];
};

type DiffFile = { file: string; added: number; removed: number; oldStart?: number; oldLen?: number; newStart?: number };

/** Files in a unified diff with +/- counts and the first hunk's position. */
function diffFiles(diff = ""): DiffFile[] {
  const files: DiffFile[] = [];
  for (const line of diff.split("\n")) {
    const head = line.match(/^diff --git a\/(\S+)/);
    if (head) files.push({ file: head[1], added: 0, removed: 0 });
    const f = files.at(-1);
    if (!f) continue;
    const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)/);
    if (hunk && f.oldStart === undefined) Object.assign(f, { oldStart: +hunk[1], oldLen: +(hunk[2] ?? 1), newStart: +hunk[3] });
    else if (line.startsWith("+") && !line.startsWith("+++")) f.added++;
    else if (line.startsWith("-") && !line.startsWith("---")) f.removed++;
  }
  return files;
}

/** A deep link to the changed file in the PR, where the host supports one; else the PR itself. */
function fileLink(prUrl: string, f: DiffFile) {
  // GitHub anchors a file in "Files changed" by the SHA-256 of its path; L<n> is a line on the old side.
  if (prUrl.includes("github.com")) return `${prUrl}/files#diff-${createHash("sha256").update(f.file).digest("hex")}${f.oldStart ? `L${f.oldStart}` : ""}`;
  if (prUrl.includes("dev.azure.com")) return `${prUrl}?_a=files&path=/${encodeURIComponent(f.file)}`;
  return prUrl;
}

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
    const change = read(join(dir, "change-context.json")) ?? {};
    const files = diffFiles(read(join(dir, "intake.json"))?.diff);
    const full = new Map<string, any>((results?.comparison ?? []).map((c: any) => [c.id, c]));
    const reason = (id: string) => plan?.selected?.find((s: any) => s.id === id)?.reason;
    const finishedAt = new Date(clock).toISOString();
    const site = l.url ? new URL(l.url).origin : "";
    const bugs: Bug[] = (l.bugs ?? []).map((b: any) => {
      const c = full.get(b.scenario) ?? {};
      const f = investigation.findings?.find((x: any) => x.id === b.scenario) ?? {};
      // The component the failure points to: the Investigator's, else the Change Analyst's first changed component.
      const component: string | undefined = f.component || change.changedComponents?.[0];
      const touched = files.find((d) => component?.split("#")[0] === d.file) ?? (files.length === 1 ? files[0] : undefined);
      const reproduced = b.verdict === "regression";
      return {
        key: b.key,
        url: b.url ?? `${site}/browse/${b.key}`, // older nights stored only the Jira key
        created: b.created !== false,
        ticket: l.ticket,
        pr: l.pr?.number,
        scenario: b.scenario,
        verdict: b.verdict,
        title: b.title ?? f.title ?? c.title,
        severity: b.severity ?? f.severity ?? "major",
        impact: f.impact,
        cause: f.suspectedCause,
        component,
        confidence: reproduced && touched ? "high" : reproduced ? "medium" : "low",
        evidence:
          touched && l.pr
            ? {
                file: touched.file,
                url: fileLink(l.pr.url, touched),
                lines: touched.oldStart ? `${touched.oldStart}–${touched.oldStart + Math.max((touched.oldLen ?? 1) - 1, 0)}` : "",
                added: touched.added,
                removed: touched.removed,
              }
            : undefined,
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
      change: investigation.summary ?? change.summary,
      features: change.affectedFeatures ?? [],
      rules: change.affectedRules ?? [],
      gaps: plan?.gaps ?? [],
      scenarios: (l.comparison ?? []).map((c: any) => ({ ...c, reason: reason(c.id) })),
      bugs,
      sonar: l.sonar ?? read(join(dir, "sonar.json")),
      omegaRun: l.omegaRun,
      resumed: !!l.resumed,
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
    words: { app: night.target, tracker: "Jira", ready: "Ready for QA", passed: "Done", failed: "In Progress", base: "main", mode: "shared", ...night.words },
    started: night.started,
    finished: night.finished,
    tickets,
    bugs: tickets.flatMap((t) => t.bugs),
    suite: night.suite ?? [],
    history,
    resumes: night.resumes ?? [],
    dutyUntil: night.dutyUntil,
    selfIssues: [
      ...(night.issues ?? []),
      // Nights saved before issues were logged still record their restarts.
      ...(night.issues?.some((i: any) => i.kind === "interrupted") ? [] : (night.resumes ?? []).map((at: string) => ({ at, kind: "interrupted", message: "The run was interrupted and restarted; it continued from the last saved step." }))),
      ...tickets.flatMap((t) =>
        t.scenarios
          .filter((s) => ["flaky", "blocked"].includes(s.verdict))
          .map((s) => ({
            kind: s.verdict,
            key: t.key,
            message:
              s.verdict === "flaky"
                ? `${s.id} failed once on QA and passed on the rerun; Alfred could not tell if it is a real problem.`
                : `${s.id} could not run to the end (${String(s.failure?.message ?? "setup error").slice(0, 140)}); no verdict.`,
          })),
      ),
      ...tickets
        .filter((t) => t.started && t.sonar && ["PENDING", "NONE"].includes(t.sonar.status))
        .map((t) => ({
          kind: "sonar",
          key: t.key,
          message: t.sonar!.status === "PENDING" ? "SonarQube had not analysed the PR's latest commit yet, so its code quality was not checked." : "SonarQube has no analysis for this PR (it may target a branch SonarQube does not analyse), so its code quality was not checked.",
        })),
    ],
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
