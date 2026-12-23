// The night report as a Jira issue, for people who live in Jira: summary, tickets table and bugs in ADF,
// the full HTML report attached, linked to every tested ticket. Idempotent per night (label alfred-<night id>).
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as jira from "../integrations/jira.js";
import { duration, hhmm, longDate, type Model } from "./model.js";

const text = (t: string, marks?: object[]) => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const bold = (t: string) => text(t, [{ type: "strong" }]);
const p = (...content: object[]) => ({ type: "paragraph", content });
const h = (level: number, t: string) => ({ type: "heading", attrs: { level }, content: [text(t)] });
const card = (url: string) => ({ type: "inlineCard", attrs: { url } }); // Jira renders the issue key with its title and status
const lozenge = (t: string, color: "green" | "red" | "yellow" | "neutral" | "blue") => ({ type: "status", attrs: { text: t, color, localId: randomUUID() } });
const cell = (header: boolean, ...content: object[]) => ({ type: header ? "tableHeader" : "tableCell", attrs: {}, content: [p(...content)] });
const table = (head: string[], rows: object[][][]) => ({
  type: "table",
  attrs: { isNumberColumnEnabled: false, layout: "default" },
  content: [
    { type: "tableRow", content: head.map((x) => cell(true, text(x))) },
    ...rows.map((r) => ({ type: "tableRow", content: r.map((c) => cell(false, ...c)) })),
  ],
});
const bullets = (items: object[][]) => ({ type: "bulletList", content: items.map((c) => ({ type: "listItem", content: [p(...c)] })) });

const RESULT: Record<string, [string, "green" | "red" | "yellow" | "neutral"]> = {
  passed: ["PASSED", "green"],
  failed: ["FAILED", "red"],
  "needs-review": ["NEEDS REVIEW", "yellow"],
  error: ["RUN ERROR", "yellow"],
  "no-pr": ["NO PR", "neutral"],
  "not-deployed": ["NOT ON QA", "neutral"],
};

export function nightReportAdf(m: Model) {
  const tested = m.tickets.filter((t) => t.started);
  const scenarios = tested.flatMap((t) => t.scenarios);
  const regressions = m.bugs.filter((b) => b.verdict === "regression");
  const n = (o: string) => m.tickets.filter((t) => t.outcome === o).length;
  const content: object[] = [
    p(
      lozenge(regressions.length || n("needs-review") || n("error") ? "ACTION REQUIRED" : "ALL CLEAR", regressions.length ? "red" : "green"),
      text(`  ${longDate(m.started)}, ${hhmm(m.started)}–${hhmm(m.finished)}`),
    ),
    table(
      ["Tickets tested", "Scenarios passed", "Verified regressions", "Runtime"],
      [[
        [bold(`${tested.length}/${m.tickets.length}`)],
        [bold(`${scenarios.filter((s) => s.verdict === "ok").length}/${scenarios.length}`)],
        [bold(String(regressions.length))],
        [bold(duration(new Date(m.finished).getTime() - new Date(m.started).getTime()))],
      ]],
    ),
  ];
  if (regressions.length) {
    content.push(h(3, "Needs attention"));
    content.push(bullets(regressions.map((b) => [card(b.url), text(` ${b.severity}: ${b.title} (from `), card(m.tickets.find((t) => t.key === b.ticket)!.url), text(")")])));
  }
  const waiting = m.tickets.filter((t) => !t.started || t.outcome === "needs-review" || t.sonar?.status === "ERROR");
  if (waiting.length)
    content.push(
      bullets(
        waiting.map((t) => [
          card(t.url),
          text(
            ` ${t.sonar?.status === "ERROR" ? "fails the SonarQube quality gate" : t.outcome === "no-pr" ? "has no linked pull request" : t.outcome === "not-deployed" ? "PR is not deployed to QA" : "needs a human review"}`,
          ),
        ]),
      ),
    );
  content.push(h(3, "Tickets"));
  content.push(
    table(
      ["Ticket", "Result", "PR", "Tests", "Bugs"],
      m.tickets.map((t) => [
        [card(t.url)],
        [lozenge(...(RESULT[t.outcome] ?? [t.outcome.toUpperCase(), "neutral"]))],
        t.pr ? [text(`#${t.pr.number}`, [{ type: "link", attrs: { href: t.pr.url } }])] : [text("—")],
        [text(t.scenarios.length ? `${t.scenarios.filter((s) => s.verdict === "ok").length}/${t.scenarios.length}` : "—")],
        t.bugs.length ? t.bugs.flatMap((b, i) => [...(i ? [text(" ")] : []), card(b.url)]) : [text("—")],
      ]),
    ),
  );
  const added = m.suite.filter((s) => s.status === "validated" || s.status === "published").flatMap((s) => s.scenarios ?? []);
  if (added.length) content.push(h(3, "New regression tests"), p(text(added.join(", "))));
  content.push(h(3, "What went wrong with Alfred"));
  content.push(
    m.selfIssues.length
      ? bullets(m.selfIssues.map((i) => [...(i.key ? [text(`${i.key}: `)] : []), text(i.message)]))
      : p(text("Nothing: every ticket got a verdict and every PR's code was checked.")),
  );
  content.push(p(text("Full report with reproduction steps and screenshots: report-alfred.html (attached). Every step is in run.log.", [{ type: "em" }])));
  return { type: "doc", version: 1, content };
}

/** Creates (once per night) the report issue, attaches the HTML and links it to every tested ticket. */
export async function postNightReport(m: Model, nightDir: string) {
  const label = `alfred-${m.id}`;
  let [key] = await jira.search(`project = ${jira.project()} AND labels = "${label}"`, 1);
  if (!key) {
    key = await jira.createIssue({
      type: "Task",
      summary: `Alfred nightly QA report — ${longDate(m.started)}, ${hhmm(m.started)}–${hhmm(m.finished)}`,
      description: nightReportAdf(m),
      labels: ["alfred", "alfred-night-report", label],
    });
    const html = join(nightDir, "report-alfred.html");
    if (existsSync(html)) await jira.attach(key, html);
  }
  for (const t of m.tickets.filter((t) => t.started)) await jira.link(key, t.key);
  return { key, url: jira.browseUrl(key) };
}
