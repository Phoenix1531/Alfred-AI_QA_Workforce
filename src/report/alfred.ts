// Alfred theme: the nightly QA report in plain words on a dark, Batcave-like page.
// The theme lives in colour, type and the crest only; every heading and status reads plainly for people and agents.
import { duration, esc, hhmm, keyLinker, longDate, shortSha, type Model, type Words } from "./model.js";

let K: (key: string) => string = esc;
let W: Words; // the team's own names for states and branches, set per render
const QA = () => (W.mode === "per-pr" ? "the PR preview" : "QA");

const RESULT = (): Record<string, { label: string; cls: string }> => ({
  passed: { label: `Passed — moved to ${W.passed}`, cls: "ok" },
  failed: { label: `Failed — back to ${W.failed}`, cls: "bad" },
  "needs-review": { label: `Needs review — left in ${W.ready}`, cls: "warn" },
  "no-pr": { label: "Not tested — no pull request linked", cls: "off" },
  "not-deployed": { label: `Not tested — PR not ready on ${QA()}`, cls: "off" },
  error: { label: "Run error — not judged", cls: "warn" },
});
const VERDICT: Record<string, string> = {
  ok: "Passed",
  regression: "Regression",
  "pre-existing": "Already broken on the base branch",
  flaky: "Flaky",
  blocked: "Blocked",
  "needs-review": "Needs review",
};
const ORDER = ["failed", "needs-review", "error", "passed", "not-deployed", "no-pr"];

const CREST = `<svg class="crest" viewBox="0 0 120 48" aria-hidden="true"><path fill="currentColor" d="M60 9c2 3 3 6 3 9l4-6 1 9c6-9 21-11 33-7-8 3-12 9-11 17-6-6-15-6-19 0-4-6-8-3-11 4-3-7-7-10-11-4-4-6-13-6-19 0 1-8-3-14-11-17 12-4 27-2 33 7l1-9 4 6c0-3 1-6 3-9z"/></svg>`;

const dot = (cls: string) => `<i class="dot ${cls}" aria-hidden="true"></i>`;

const human = (ms: number) => {
  const t = Math.round(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
  return h ? `${h}h ${m}m` : `${m}m ${String(sec).padStart(2, "0")}s`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const area = (id: string) => id.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());

function summary(m: Model) {
  const tested = m.tickets.filter((t) => t.started);
  const scenarios = tested.flatMap((t) => t.scenarios);
  const okScenarios = scenarios.filter((s) => s.verdict === "ok").length;
  const regressions = m.bugs.filter((b) => b.verdict === "regression");
  const n = (o: string) => m.tickets.filter((t) => t.outcome === o).length;
  const review = n("needs-review") + n("error");
  const sonarFailed = m.tickets.filter((t) => t.sonar?.status === "ERROR");
  const action = regressions.length + review + sonarFailed.length + (m.tickets.length - tested.length) > 0;
  const hour = new Date(m.finished).getHours();
  const greeting = hour < 12 ? "Good morning." : hour < 18 ? "Good afternoon." : "Good evening.";
  const headline = regressions.length
    ? `${plural(regressions.length, "regression")} caught.`
    : n("failed")
      ? `${plural(n("failed"), "ticket")} failed.`
      : review
        ? `${plural(review, "ticket")} need${review === 1 ? "s" : ""} review.`
        : tested.length
          ? "Everything passed."
          : "Nothing was tested.";
  const parts = [`${n("passed")} passed`];
  if (n("failed")) parts.push(`${n("failed")} ${regressions.length ? "introduced regressions" : "failed"}`);
  if (review) parts.push(`${review} need${review === 1 ? "s" : ""} review`);
  const waiting = [
    n("no-pr") ? `${plural(n("no-pr"), "ticket")} ${n("no-pr") === 1 ? "is" : "are"} awaiting a PR` : "",
    n("not-deployed") ? `${plural(n("not-deployed"), "ticket")} ${n("not-deployed") === 1 ? "is" : "are"} not ready on ${QA()}` : "",
  ].filter(Boolean);
  const sentence = `${tested.length === 1 ? "One change was" : `${tested.length} changes were`} verified against staging: ${parts.join(", ")}.${waiting.length ? ` ${waiting.join(" and ").replace(/^./, (c) => c.toUpperCase())}.` : ""}`;
  const stats: [string, string, string][] = [
    [`${tested.length}/${m.tickets.length}`, "Tickets tested", `${W.tracker} tickets in ${W.ready}`],
    [`${okScenarios}/${scenarios.length}`, "Test scenarios passed", `individual browser scenarios on ${QA()}`],
    [String(regressions.length), "Verified regressions", "reproduced on a clean rerun"],
    [human(new Date(m.finished).getTime() - new Date(m.started).getTime()), "Total QA runtime", `${hhmm(m.started)} – ${hhmm(m.finished)}`],
  ];
  const others: string[] = [];
  for (const b of m.bugs.filter((b) => b.verdict !== "regression")) others.push(`${K(b.key)} ${esc(b.title)} — already broken on ${esc(W.base)}`);
  for (const t of sonarFailed) others.push(`${K(t.key)} PR #${t.pr?.number} fails the SonarQube quality gate`);
  for (const t of m.tickets) {
    if (t.outcome === "needs-review")
      others.push(`${K(t.key)} needs a human review: ${esc(t.scenarios.filter((s) => s.verdict !== "ok").map((s) => `${s.id} ${VERDICT[s.verdict] ?? s.verdict}`).join(", ") || "unclear result")}`);
    if (t.outcome === "error") others.push(`${K(t.key)} could not be tested: ${esc(t.error ?? "run error")}`);
    if (t.outcome === "no-pr") others.push(`${K(t.key)} has no linked pull request`);
    if (t.outcome === "not-deployed") others.push(`${K(t.key)} PR #${t.pr?.number} is not ready on ${QA()} yet`);
  }
  return `<section id="summary" class="summary">
    <p class="greet">${greeting}</p>
    <p class="brief">Your ${esc(W.app)} QA briefing · ${esc(longDate(m.started))}</p>
    <p class="status ${action ? "act" : "clear"}">${action ? "Action required" : "All clear"}</p>
    <h1>${headline}</h1>
    <p class="lede">${sentence}</p>
    <div class="metrics">${stats.map(([v, k, hint]) => `<div><strong>${v}</strong><span>${k}</span><small>${esc(hint)}</small></div>`).join("")}</div>
    ${
      regressions.length
        ? `<h2>Your attention is needed</h2><div class="cards">${regressions
            .map(
              (b) => `<a class="card" href="#${esc(b.key)}"><span class="sev">${esc(b.severity)}</span><strong>${esc(b.title)}</strong>
                <span class="keys mono">${esc(b.key)} · ${esc(b.ticket)}${b.pr ? ` · PR #${b.pr}` : ""}</span></a>`,
            )
            .join("")}</div>`
        : ""
    }
    ${others.length ? `<ul class="also">${others.map((o) => `<li>${o}</li>`).join("")}</ul>` : ""}
  </section>`;
}

function tickets(m: Model) {
  const rows = [...m.tickets].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome));
  return `<section id="tickets"><h2>Tickets</h2><div class="scroll"><table class="grid">
    <thead><tr><th>Ticket</th><th>Title</th><th>PR</th><th>Result</th><th>Tests</th><th class="r">Time</th></tr></thead><tbody>
    ${rows
      .map((t) => {
        const r = RESULT()[t.outcome] ?? { label: t.outcome, cls: "off" };
        const passed = t.scenarios.filter((s) => s.verdict === "ok").length;
        return `<tr><td class="mono">${K(t.key)}</td><td>${esc(t.summary)}</td>
          <td class="mono">${t.pr ? `<a href="${esc(t.pr.url)}" target="_blank" rel="noopener">#${t.pr.number}</a>` : "—"}</td>
          <td>${dot(r.cls)}${r.label}${t.bugs.length ? `<div class="sub">Bugs: ${t.bugs.map((b) => K(b.key)).join(", ")}</div>` : ""}${t.resumed ? `<div class="sub">Resumed from checkpoint after an interruption</div>` : ""}</td>
          <td class="mono">${t.scenarios.length ? `${passed}/${t.scenarios.length}` : "—"}</td>
          <td class="r mono">${t.started ? duration(t.ms) : "—"}</td></tr>`;
      })
      .join("")}</tbody></table></div></section>`;
}

function bug(b: Model["bugs"][number]) {
  const regression = b.verdict === "regression";
  const shot = (src: string | undefined, label: string) =>
    src ? `<figure><figcaption>${label}</figcaption><button type="button" class="frame" data-label="${esc(label)}"><img src="${src}" alt="${esc(label)} screenshot"></button></figure>` : "";
  return `<article class="bug" id="${esc(b.key)}">
    <header><span class="mono">${K(b.key)}</span><span class="sev">${esc(b.severity)}</span><span class="muted">from ${K(b.ticket)}${b.pr ? `, PR #${b.pr}` : ""} · ${esc(b.scenario)}</span></header>
    <h3>${esc(b.title)}</h3>
    <p>${regression ? `Passes on staging (<span class="mono">${shortSha(b.shas?.base)}</span>), fails on ${QA()} (<span class="mono">${shortSha(b.shas?.head)}</span>). The failure repeated on a clean rerun.` : "Fails on staging and on QA alike: already broken on main, not caused by this PR."}${b.impact ? ` ${esc(b.impact)}` : ""}</p>
    <div class="cols">
      <div>${b.steps.length ? `<h4>Steps to reproduce</h4><ol>${b.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}</div>
      <div>${b.failure ? `<h4>Expected vs actual</h4><dl class="ev"><dt>Step ${b.failure.step}</dt><dd>${esc(b.failure.message)}</dd><dt>Expected</dt><dd class="mono">${esc(JSON.stringify(b.failure.expected))}</dd><dt>Actual</dt><dd class="mono bad-t">${esc(JSON.stringify(b.failure.actual))}</dd></dl>` : ""}
      ${b.cause || b.component ? `<h4>Likely cause <span class="conf ${b.confidence}">${b.confidence} confidence</span></h4>
        ${b.component ? `<p><code>${esc(b.component)}</code></p>` : ""}${b.cause ? `<p>${esc(b.cause)}</p>` : ""}
        <p class="evid">${regression ? `Reproduces on ${QA()} on a clean rerun and passes on staging.` : `Fails on staging and ${QA()} alike.`}${
          b.evidence ? ` The PR changes <a href="${esc(b.evidence.url)}" target="_blank" rel="noopener"><code>${esc(b.evidence.file)}</code>${b.evidence.lines ? `, lines ${b.evidence.lines}` : ""}</a> (−${b.evidence.removed} +${b.evidence.added}).` : ""
        }</p>` : ""}</div>
    </div>
    ${b.screenshot ? `<div class="shots">${shot(b.baseScreenshot, `Staging · step ${b.failure?.step ?? ""}`)}${shot(b.screenshot, `${W.mode === "per-pr" ? "Preview" : "QA"} · step ${b.failure?.step ?? ""}`)}</div>` : ""}
  </article>`;
}

function quality(m: Model) {
  const rows = m.tickets.filter((t) => t.sonar);
  if (!rows.length) return "";
  const gate: Record<string, [string, string]> = { OK: ["Passed", "ok"], ERROR: ["Failed", "bad"], PENDING: ["Not analysed yet", "warn"], NONE: ["No analysis", "off"] };
  return `<section id="quality"><h2>Code quality <small>SonarQube quality gate per PR</small></h2><div class="scroll"><table class="grid"><thead><tr><th>Ticket</th><th>PR</th><th>Gate</th><th>Findings</th></tr></thead><tbody>
    ${rows
      .map((t) => {
        const s = t.sonar!;
        const [label, cls] = gate[s.status] ?? [s.status, "off"];
        const notes = [...s.failedConditions.map((c: any) => `${c.metric}: ${c.actual} (limit ${c.threshold})`), ...s.issues.map((i: any) => `${i.severity} ${i.type}: ${i.message} — ${i.where}`)];
        return `<tr><td class="mono">${K(t.key)}</td><td class="mono">${t.pr ? `#${t.pr.number}` : ""}</td><td class="nowrap">${dot(cls)}<a href="${esc(s.url)}" target="_blank" rel="noopener">${label}</a></td>
          <td>${notes.length ? `<ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : `<span class="muted">None</span>`}</td></tr>`;
      })
      .join("")}</tbody></table></div></section>`;
}

function suite(m: Model) {
  if (!m.suite.length) return "";
  return `<section id="suite"><h2>New regression tests <small>written by Tirion; coverage tests must pass on ${QA()}, bug reproductions must fail on ${QA()} and pass on staging</small></h2><table class="grid"><tbody>
    ${m.suite
      .map(
        (s) => `<tr><td class="mono">${s.kind === "bug" && s.bug ? `${K(s.bug)}<div class="sub">bug reproduction</div>` : `${K(s.ticket)}<div class="sub">coverage</div>`}</td><td>${s.scenarios?.length ? s.scenarios.map((id) => `<span class="mono">${esc(id)}</span>`).join("<br>") : `<span class="muted">None kept${s.reason ? `: ${esc(s.reason)}` : ""}</span>`}</td>
        <td class="nowrap">${s.status === "published" ? `${dot("ok")}<a href="${esc(s.pr)}" target="_blank" rel="noopener">PR opened</a>` : s.status === "validated" ? `${dot("ok")}Validated` : `${dot("off")}Rejected`}</td></tr>`,
      )
      .join("")}</tbody></table></section>`;
}

function knowledge(m: Model) {
  const tested = m.tickets.filter((t) => t.started);
  const reused = new Set(tested.flatMap((t) => t.scenarios.map((s) => s.id)));
  const added = m.suite.filter((s) => s.status === "validated" || s.status === "published").flatMap((s) => s.scenarios ?? []);
  const areas = tested.filter((t) => t.features.length);
  const gaps = tested.flatMap((t) => t.gaps.map((g) => ({ ...g, ticket: t.key })));
  const metric = (v: number, k: string) => `<div><strong>${v}</strong><span>${k}</span></div>`;
  return `<section id="knowledge"><h2>Knowledge and regression suite <small>what this run adds to Alfred's product memory</small></h2>
    <div class="metrics small">${metric(added.length, "Regression scenarios added")}${metric(reused.size, "Existing scenarios reused")}${metric(new Set(areas.flatMap((t) => t.features)).size, "Product areas exercised")}${metric(gaps.length, "Coverage gaps recorded")}</div>
    ${areas.length ? `<h4>Product areas exercised</h4><ul class="plainlist">${areas.map((t) => `<li>${K(t.key)} ${t.features.map((f) => esc(area(f))).join(", ")}${t.rules.length ? ` <span class="muted">→ ${t.rules.map((r) => esc(area(r))).join(", ")}</span>` : ""}</li>`).join("")}</ul>` : ""}
    ${added.length ? `<h4>Scenarios added</h4><ul class="plainlist">${added.map((id) => `<li class="mono">${esc(id)}</li>`).join("")}</ul>` : ""}
    ${gaps.length ? `<h4>Coverage gaps recorded</h4><ul class="plainlist">${gaps.slice(0, 8).map((g) => `<li>${K(g.ticket)} ${esc(g.criterion)}</li>`).join("")}${gaps.length > 8 ? `<li class="muted">and ${gaps.length - 8} more</li>` : ""}</ul>` : ""}
    <p class="note">Scenarios count as added only after they pass on ${QA()}. Gaps are acceptance criteria no existing scenario covers; they feed the next suite update.</p>
  </section>`;
}

function selfReport(m: Model) {
  const label: Record<string, string> = { interrupted: "Interrupted", error: "Run error", tirion: "Tirion", jira: "Jira", tracker: "Tracker", notify: "Report delivery", flaky: "Flaky test", blocked: "Blocked test", sonar: "No code check" };
  return `<section id="alfred-issues"><h2>What went wrong with Alfred <small>its own problems tonight, not the product's</small></h2>${
    m.selfIssues.length
      ? `<table class="grid"><tbody>${m.selfIssues
          .map((i) => `<tr><td class="nowrap mono muted">${i.at ? hhmm(i.at) : ""}</td><td class="nowrap">${dot(i.kind === "interrupted" ? "warn" : i.kind === "error" || i.kind === "jira" ? "bad" : "warn")}${label[i.kind] ?? esc(i.kind)}</td><td>${i.key ? `${K(i.key)} ` : ""}${esc(i.message)}</td></tr>`)
          .join("")}</tbody></table>`
      : `<p class="muted">Nothing went wrong with Alfred itself: every ticket got a verdict, every test ran to the end and every PR's code was checked.</p>`
  }</section>`;
}

function details(m: Model) {
  const shas = m.bugs[0]?.shas;
  return `<section id="details"><h2>Run details</h2><dl class="kv">
    <dt>Run</dt><dd class="mono">${esc(m.id)}</dd>
    <dt>Window</dt><dd>${hhmm(m.started)} – ${hhmm(m.finished)} (${duration(new Date(m.finished).getTime() - new Date(m.started).getTime())})${m.dutyUntil ? ` · on duty for late tickets until ${hhmm(m.dutyUntil)}, checking ${esc(W.tracker)} every 10 minutes` : ""}</dd>
    <dt>Log</dt><dd class="mono">run.log (every step, timestamped)</dd>
    ${m.resumes.length ? `<dt>Resumed</dt><dd>${m.resumes.map(hhmm).join(", ")} — the run was interrupted and continued from its last checkpoint; finished work was not repeated</dd>` : ""}
    ${shas ? `<dt>Compared</dt><dd>staging <span class="mono">${shortSha(shas.base)}</span> (${esc(W.base)}) vs ${QA()} <span class="mono">${shortSha(shas.head)}</span></dd>` : ""}
    <dt>Omega runs</dt><dd>${m.tickets.filter((t) => t.omegaRun).map((t) => `${K(t.key)} <span class="mono muted">${esc(t.omegaRun)}</span>`).join("<br>") || "—"}</dd>
  </dl></section>`;
}

export function renderAlfred(m: Model) {
  K = keyLinker(m);
  W = m.words;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Alfred · Nightly QA report · ${esc(longDate(m.started))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{
  --bg:#0B0D10;--rail:#0F1216;--surface:#14181D;--raise:#1A1F25;--line:#232931;--line-2:#2E353E;
  --text:#E9E5DC;--soft:#B9B4AA;--muted:#837E76;
  --gold:#C9A75E;
  --ok:#7DB38E;--bad:#E07563;--warn:#D9AB4F;--off:#6B6F76;
}
*{box-sizing:border-box}
html{background:var(--bg);scrollbar-color:#2E353E transparent;scrollbar-width:thin}
*{scrollbar-width:thin;scrollbar-color:#2E353E transparent}
::-webkit-scrollbar{width:10px;height:10px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:#262C34;border-radius:10px;border:3px solid var(--bg)}
::-webkit-scrollbar-thumb:hover{background:#7A6638}
aside::-webkit-scrollbar-thumb{border-color:var(--rail)}
::-webkit-scrollbar-corner{background:transparent}
body{margin:0;color:var(--text);font:15px/1.6 Inter,system-ui,sans-serif;
  background:
    radial-gradient(900px 420px at 78% -140px, rgba(201,167,94,.10), transparent 70%),
    repeating-linear-gradient(135deg, rgba(255,255,255,.012) 0 2px, transparent 2px 6px),
    var(--bg);
  background-attachment:fixed}
a{color:inherit;text-decoration-color:var(--line-2);text-underline-offset:3px}a:hover{color:var(--gold);text-decoration-color:var(--gold)}
a.key{text-decoration:underline;text-decoration-color:rgba(201,167,94,.55);text-decoration-thickness:1px;white-space:nowrap}
.mono{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:.9em}
.muted{color:var(--muted)}.nowrap{white-space:nowrap}
.layout{display:grid;grid-template-columns:280px minmax(0,1fr);min-height:100vh;background:linear-gradient(90deg,var(--rail) 280px,transparent 280px)}
aside{position:sticky;top:0;height:100vh;overflow:auto;background:linear-gradient(180deg,var(--rail),rgba(15,18,22,.92));border-right:1px solid var(--line);padding:32px 26px}
.crest{width:58px;color:var(--gold);display:block;margin-bottom:14px;filter:drop-shadow(0 0 18px rgba(201,167,94,.25))}
.brand{font:600 12px Inter,sans-serif;letter-spacing:.32em;color:var(--gold)}
.title{font:500 30px/1.1 "Cormorant Garamond",serif;margin:6px 0 4px;color:var(--text)}
.when{color:var(--muted);font-size:13px;margin:0 0 26px}
.stats{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--line);border:1px solid var(--line);border-radius:10px;overflow:hidden;margin-bottom:26px}
.stats div{background:var(--surface);padding:12px 14px}
.stats span{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.stats strong{font:500 24px "IBM Plex Mono",monospace}
.stats .ok strong{color:var(--ok)}.stats .bad strong{color:var(--bad)}
.stats div:last-child:nth-child(odd){grid-column:span 2}
.nav h5{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin:0 0 8px;font-weight:500}
.nav a{display:flex;gap:10px;align-items:baseline;text-decoration:none;padding:7px 8px;margin:0 -8px;border-radius:6px;color:var(--soft);font-size:13px}
.nav a:hover{background:var(--raise);color:var(--text)}
.nav a b{font:500 12px "IBM Plex Mono",monospace;color:var(--text);min-width:52px}
.dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:8px;vertical-align:1px;background:var(--off)}
.dot.ok{background:var(--ok)}.dot.bad{background:var(--bad)}.dot.warn{background:var(--warn)}
.nav .dot{margin:0;flex:none;align-self:center}
main{padding:40px 48px 72px;max-width:1080px}
section{margin-bottom:44px}
h2{font:600 13px Inter,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:var(--soft);margin:0 0 14px;padding-bottom:10px;border-bottom:1px solid var(--line);display:flex;gap:10px;align-items:baseline}
h2::before{content:"";width:14px;height:1px;background:var(--gold);align-self:center}
h2 small{font-size:12px;letter-spacing:0;text-transform:none;color:var(--muted);font-weight:400}
.attn{margin:0;padding:0;list-style:none;counter-reset:a;background:var(--surface);border:1px solid var(--line);border-radius:10px}
.attn li{counter-increment:a;padding:12px 16px 12px 44px;position:relative;border-top:1px solid var(--line)}
.attn li:first-child{border-top:0}
.attn li::before{content:counter(a);position:absolute;left:16px;top:12px;font:500 12px "IBM Plex Mono",monospace;color:var(--gold)}
.sev{font:500 11px Inter,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--bad);border:1px solid rgba(224,117,99,.4);border-radius:4px;padding:1px 6px;margin:0 6px;white-space:nowrap}
.scroll{overflow-x:auto}
.grid{width:100%;border-collapse:collapse;font-size:14px}
.grid th{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);font-weight:500;text-align:left;padding:0 14px 10px 0}
.grid td{padding:12px 14px 12px 0;border-top:1px solid var(--line);vertical-align:top}
.grid .r{text-align:right;padding-right:0}
.grid ul{margin:0;padding-left:16px}
.sub{font-size:12px;color:var(--muted);margin-top:2px}
.bug{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:22px 24px;margin-bottom:18px}
.bug header{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;font-size:13px}
.bug h3{font:500 24px/1.25 "Cormorant Garamond",serif;margin:8px 0 10px;color:var(--text)}
.bug p{color:var(--soft);margin:0 0 12px}
.bug h4{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);font-weight:500;margin:14px 0 6px}
.bug ol{margin:0;padding-left:20px;color:var(--soft)}
.cols{display:grid;grid-template-columns:1.2fr 1fr;gap:28px}
.ev{display:grid;grid-template-columns:80px 1fr;gap:4px 12px;margin:0}
.ev dt{color:var(--muted);font-size:13px}.ev dd{margin:0}
.bad-t{color:var(--bad)}
.shots{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:18px}
figure{margin:0}
figcaption{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:6px}
.frame{display:block;width:100%;aspect-ratio:16/10;padding:0;overflow:hidden;border-radius:8px;border:1px solid var(--line-2);background:#000;cursor:zoom-in;position:relative}
.frame img{width:100%;height:100%;object-fit:cover;object-position:top center;display:block;transition:opacity .15s}
.frame:hover img{opacity:.85}
.frame::after{content:"View full page";position:absolute;right:10px;bottom:10px;font:500 11px Inter,sans-serif;letter-spacing:.06em;color:var(--text);background:rgba(11,13,16,.8);border:1px solid var(--line-2);border-radius:5px;padding:3px 8px;opacity:0;transition:opacity .15s}
.frame:hover::after,.frame:focus-visible::after{opacity:1}
dialog.lb{width:min(1100px,94vw);max-height:92vh;padding:0;border:1px solid var(--line-2);border-radius:10px;background:var(--surface);color:var(--text);overflow:hidden}
dialog.lb::backdrop{background:rgba(5,6,8,.82)}
dialog.lb header{display:flex;justify-content:space-between;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);font-size:13px}
dialog.lb button{background:none;border:1px solid var(--line-2);color:var(--text);border-radius:6px;padding:3px 10px;cursor:pointer;font:inherit}
dialog.lb .body{overflow:auto;max-height:calc(92vh - 46px)}
dialog.lb img{width:100%;display:block}
.summary{margin-bottom:52px}
.greet{font:italic 500 22px "Cormorant Garamond",serif;color:var(--gold);margin:0}
.brief{color:var(--muted);margin:2px 0 22px;font-size:14px}
.status{display:inline-block;font:600 11px Inter,sans-serif;letter-spacing:.14em;text-transform:uppercase;padding:4px 10px;border-radius:5px;margin:0 0 12px}
.status.act{color:var(--bad);background:rgba(224,117,99,.1);border:1px solid rgba(224,117,99,.35)}
.status.clear{color:var(--ok);background:rgba(125,179,142,.1);border:1px solid rgba(125,179,142,.35)}
.summary h1{font:500 40px/1.1 "Cormorant Garamond",serif;margin:0 0 10px}
.lede{color:var(--soft);font-size:16px;max-width:720px;margin:0 0 26px}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-bottom:30px}
.metrics div{background:var(--surface);padding:16px 18px}
.metrics strong{display:block;font:500 28px "IBM Plex Mono",monospace;color:var(--text)}
.metrics span{display:block;font-size:13px;color:var(--soft);margin-top:2px}
.metrics small{display:block;font-size:12px;color:var(--muted)}
.metrics.small strong{font-size:22px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.card{display:flex;flex-direction:column;gap:6px;align-items:flex-start;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px 18px;text-decoration:none}
.card:hover{border-color:rgba(201,167,94,.5);color:var(--text)}
.card .sev{margin:0}.card strong{font-weight:500;font-size:16px;line-height:1.35}.card .keys{color:var(--muted);font-size:12px}
.also{list-style:none;padding:0;margin:16px 0 0;font-size:14px;color:var(--soft)}
.also li{padding:8px 0;border-top:1px solid var(--line)}
.conf{font:500 10px Inter,sans-serif;letter-spacing:.08em;margin-left:6px;padding:1px 6px;border-radius:4px;border:1px solid var(--line-2);color:var(--soft)}
.conf.high{color:var(--ok);border-color:rgba(125,179,142,.4)}.conf.medium{color:var(--warn);border-color:rgba(217,171,79,.4)}
code{font:12.5px "IBM Plex Mono",monospace;background:var(--raise);border:1px solid var(--line);border-radius:4px;padding:1px 5px;color:var(--text)}
.evid{font-size:13px;color:var(--muted)!important}
.plainlist{list-style:none;padding:0;margin:0 0 6px;font-size:14px}
.plainlist li{padding:7px 0;border-top:1px solid var(--line)}
#knowledge h4{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);font-weight:500;margin:20px 0 6px}
.note{font-size:12px;color:var(--muted);margin-top:14px}
.kv{display:grid;grid-template-columns:120px 1fr;gap:8px 16px;margin:0;font-size:14px}
.kv dt{color:var(--muted)}.kv dd{margin:0;word-break:break-word}
.sign{margin-top:56px;padding-top:18px;border-top:1px solid var(--line);color:var(--muted);font-size:13px;display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}
.sign em{font:italic 500 20px "Cormorant Garamond",serif;color:var(--gold)}
@media (max-width:900px){
  .layout{grid-template-columns:minmax(0,1fr);background:none}
  .nav{display:none}
  aside{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line);padding:24px 16px}
  main{padding:28px 16px 56px}
  .cols,.shots{grid-template-columns:1fr}
  .metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
  .summary h1{font-size:32px}
  #tickets .grid th:nth-child(2),#tickets .grid td:nth-child(2){min-width:160px}
}
</style></head><body><div class="layout">
<aside>
  ${CREST}
  <div class="brand">ALFRED</div>
  <div class="title">Nightly QA report</div>
  <p class="when">${esc(longDate(m.started))}<br>${hhmm(m.started)} – ${hhmm(m.finished)} · ${esc(String(m.target))}</p>
  <nav class="nav"><h5>Tickets</h5>${[...m.tickets]
    .sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome))
    .map((t) => `<a href="${t.bugs[0] ? `#${esc(t.bugs[0].key)}` : "#tickets"}" title="${esc(`${t.key}: ${t.summary}`)}">${dot(RESULT()[t.outcome]?.cls ?? "off")}<b>${esc(t.key)}</b><span>${esc(t.summary)}</span></a>`)
    .join("")}</nav>
</aside>
<main>
${summary(m)}
${tickets(m)}
${m.bugs.length ? `<section id="bugs"><h2>Bugs <small>${m.bugs.length} found in this run</small></h2>${m.bugs.map(bug).join("")}</section>` : ""}
${quality(m)}
${suite(m)}
${knowledge(m)}
${selfReport(m)}
${details(m)}
<dialog class="lb" id="lb"><header><span id="lb-title"></span><button type="button" onclick="this.closest('dialog').close()">Close</button></header><div class="body"><img id="lb-img" alt=""></div></dialog>
<script>
document.querySelectorAll(".frame").forEach((f) => f.addEventListener("click", () => {
  const d = document.getElementById("lb"), img = f.querySelector("img");
  document.getElementById("lb-img").src = img.src;
  document.getElementById("lb-img").alt = img.alt;
  document.getElementById("lb-title").textContent = f.dataset.label + " — full page";
  d.showModal();
}));
document.getElementById("lb").addEventListener("click", (e) => { if (e.target.id === "lb") e.target.close(); });
</script>
<div class="sign"><span>Generated by Alfred · orchestrated by Omega · tested with Playwright · code checked by SonarQube · tests written by Tirion</span><em>— Alfred</em></div>
</main></div></body></html>`;
}
