// The night in a few plain lines, for places that are not the HTML report: Slack, Teams, and the report item in
// trackers other than Jira (GitHub Issues, Linear, Azure Boards). Markdown; `html()` for Azure DevOps fields.
import { hhmm, longDate, type Model } from "./model.js";

export function reportTitle(m: Model) {
  return `Alfred nightly QA report — ${m.words.app} — ${longDate(m.started)}, ${hhmm(m.started)}–${hhmm(m.finished)}`;
}

export function reportMarkdown(m: Model, reportUrl?: string) {
  const n = (o: string) => m.tickets.filter((t) => t.outcome === o).length;
  const tested = m.tickets.filter((t) => t.started).length;
  const regressions = m.bugs.filter((b) => b.verdict === "regression");
  const gates = m.tickets.filter((t) => t.sonar?.status === "ERROR");
  const tests = m.suite.filter((s) => s.status === "validated" || s.status === "published").flatMap((s) => s.scenarios);
  const lines = [
    `**${regressions.length ? `${regressions.length} regression${regressions.length === 1 ? "" : "s"} caught.` : n("failed") ? `${n("failed")} ticket(s) failed.` : tested ? "Everything passed." : "Nothing was tested."}** ` +
      `${tested}/${m.tickets.length} tickets tested: ${n("passed")} passed, ${n("failed")} failed, ${n("needs-review") + n("error")} need review.`,
    ...(m.bugs.length ? ["", "**Bugs**", ...m.bugs.map((b) => `- [${b.key}](${b.url}) ${b.title} (from ${b.ticket}${b.pr ? `, PR #${b.pr}` : ""})`)] : []),
    ...(gates.length ? ["", "**Sent back by the quality gate**", ...gates.map((t) => `- ${t.key} ${t.summary}`)] : []),
    ...(tests.length ? ["", `**New regression tests (Tirion)**: ${tests.join(", ")}`] : []),
    "",
    "**What went wrong with Alfred**",
    ...(m.selfIssues.length ? m.selfIssues.slice(0, 6).map((i) => `- ${i.key ? `${i.key}: ` : ""}${i.message}`) : ["- Nothing: every ticket got a verdict."]),
    ...(reportUrl ? ["", `Full report: ${reportUrl}`] : []),
  ];
  return lines.join("\n");
}

/** Markdown from reportMarkdown → simple HTML (bold, links, bullets, paragraphs). */
export function html(markdown: string) {
  const inline = (s: string) =>
    s
      .replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
      .replace(/(^|\s)(https?:\/\/\S+)/g, '$1<a href="$2">$2</a>');
  const out: string[] = [];
  let list = false;
  for (const line of markdown.split("\n")) {
    const item = line.match(/^- (.*)/);
    if (item && !list) out.push("<ul>");
    if (!item && list) out.push("</ul>");
    list = !!item;
    if (item) out.push(`<li>${inline(item[1])}</li>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push("</ul>");
  return out.join("");
}
