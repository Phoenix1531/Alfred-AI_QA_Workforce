// F1 theme: the night as an FIA-style document — provisional classification, stewards' decisions, race control log.
import { duration, esc, hhmm, keyLinker, longDate, shortSha, type Model, type Ticket, type Words } from "./model.js";

let K: (key: string) => string = esc;
let W: Words; // the team's own names for states and branches, set per render

const STATUS: Record<string, string> = {
  passed: "Classified",
  failed: "Retired",
  "needs-review": "Under investigation",
  "no-pr": "Did not start",
  "not-deployed": "Did not start",
  error: "Retired",
};
const CODE: Record<string, string> = { passed: "FIN", failed: "DNF", "needs-review": "INV", "no-pr": "DNS", "not-deployed": "DNS", error: "DNF" };
const ORDER = ["passed", "needs-review", "failed", "error", "not-deployed", "no-pr"];
// FIA timing colours, used only as small marks: purple best, green clean, yellow caution, red failure.
const MARK: Record<string, string> = { ok: "green", regression: "red", "pre-existing": "yellow", flaky: "yellow", blocked: "grey", "needs-review": "yellow" };

function classification(m: Model) {
  const rows = [...m.tickets].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome) || a.ms - b.ms);
  const fastest = Math.min(...rows.filter((t) => t.outcome === "passed").map((t) => t.ms));
  let pos = 0;
  return `<table class="cls">
    <thead><tr><th class="n">Pos</th><th>No</th><th>Ticket</th><th>PR</th><th class="n">Laps</th><th class="n">Time</th><th class="n">Gap</th><th>Sectors</th><th>Status</th></tr></thead>
    <tbody>${rows
      .map((t) => {
        const classified = t.outcome === "passed";
        const gap = classified ? (t.ms === fastest ? "—" : `+${duration(t.ms - fastest)}`) : CODE[t.outcome];
        return `<tr class="${t.outcome}">
          <td class="n">${classified ? ++pos : ""}</td>
          <td class="mono">${K(t.key)}</td>
          <td class="drv">${esc(t.summary)}</td>
          <td class="mono">${t.pr ? `<a href="${esc(t.pr.url)}">#${t.pr.number}</a>` : "—"}</td>
          <td class="n mono">${t.scenarios.length || "—"}</td>
          <td class="n mono">${t.started ? duration(t.ms) : "—"}</td>
          <td class="n mono ${classified ? "" : "code"}">${gap}</td>
          <td>${t.scenarios.map((s) => `<i class="mk ${MARK[s.verdict] ?? "grey"}" title="${esc(`${s.id}: ${s.verdict}`)}"></i>`).join("")}</td>
          <td class="st">${STATUS[t.outcome] ?? t.outcome}</td>
        </tr>`;
      })
      .join("")}</tbody></table>
    <p class="legend"><i class="mk green"></i>clean <i class="mk yellow"></i>caution · pre-existing or flaky <i class="mk red"></i>regression <i class="mk grey"></i>blocked</p>`;
}

function decision(n: number, b: Model["bugs"][number], t: Ticket) {
  const regression = b.verdict === "regression";
  const row = (k: string, v: string) => `<tr><th>${k}</th><td>${v}</td></tr>`;
  return `<article class="decision">
    <header><span>Decision ${String(n).padStart(2, "0")}</span><span class="mono">${K(b.key)}</span></header>
    <table class="doc">
      ${row("No / Ticket", `<span class="mono">${K(t.key)}</span> · ${esc(t.summary)}`)}
      ${row("Competitor", t.pr ? `<a href="${esc(t.pr.url)}">PR #${t.pr.number}</a>` : "—")}
      ${row("Time", `<span class="mono">${hhmm(b.at)}</span>`)}
      ${row("Fact", esc(b.title))}
      ${row(
        "Infringement",
        regression
          ? `Regression. Passes on staging (<span class="mono">${shortSha(b.shas?.base)}</span>), fails on QA (<span class="mono">${shortSha(b.shas?.head)}</span>). Reproduced on a clean rerun.`
          : `Pre-existing defect. Fails on staging and on QA alike; not attributed to this PR.`,
      )}
      ${row("Decision", regression ? `Ticket returned to ${esc(W.failed)}. ${b.created ? "Bug filed" : "Existing bug updated"}: <span class="mono">${K(b.key)}</span>, severity ${esc(b.severity)}.` : `Bug <span class="mono">${K(b.key)}</span> filed for the team; no penalty for this ticket.`)}
      ${b.impact ? row("Reason", esc(b.impact)) : ""}
      ${b.cause ? row("Suspected cause", esc(b.cause)) : ""}
      ${b.steps.length ? row("Reproduction", `<ol>${b.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>`) : ""}
      ${b.failure ? row("Evidence", `Step ${b.failure.step}: ${esc(b.failure.message)}. Expected <span class="mono">${esc(JSON.stringify(b.failure.expected))}</span>, found <span class="mono">${esc(JSON.stringify(b.failure.actual))}</span>.`) : ""}
    </table>
    ${b.screenshot ? `<figure><img src="${b.screenshot}" alt="QA screenshot at the failing step of ${esc(b.scenario)}"><figcaption>Fig. ${n} — QA, ${esc(b.scenario)}${b.failure ? `, step ${b.failure.step}` : ""}</figcaption></figure>` : ""}
  </article>`;
}

function technical(m: Model) {
  const rows = m.tickets.filter((t) => t.sonar);
  if (!rows.length) return "";
  const gate: Record<string, string> = { OK: "Conforms", ERROR: "Does not conform", PENDING: "Awaiting analysis", NONE: "Not analysed" };
  return `<section><h2>Technical delegate’s report <small>SonarQube quality gate, per PR</small></h2>
    <table class="cls tech"><thead><tr><th>No</th><th>PR</th><th>Gate</th><th>Findings</th></tr></thead><tbody>
    ${rows
      .map((t) => {
        const s = t.sonar!;
        const findings = [...s.failedConditions.map((c: any) => `${c.metric} ${c.actual} (limit ${c.threshold})`), ...s.issues.map((i: any) => `${i.severity.toLowerCase()} ${i.type.toLowerCase().replace("_", " ")}: ${i.message} — ${i.where}`)];
        return `<tr class="${s.status === "ERROR" ? "failed" : ""}"><td class="mono">${K(t.key)}</td><td class="mono">${t.pr ? `#${t.pr.number}` : ""}</td>
          <td class="st"><a href="${esc(s.url)}">${gate[s.status] ?? s.status}</a></td>
          <td>${findings.length ? `<ul>${findings.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : "None"}</td></tr>`;
      })
      .join("")}</tbody></table></section>`;
}

function parcFerme(m: Model) {
  if (!m.suite.length) return "";
  return `<section><h2>Parc fermé <small>Regression suite changes by Tirion</small></h2><table class="cls"><tbody>
    ${m.suite
      .map(
        (s) => `<tr><td class="mono">${K(s.ticket)}</td><td>${s.scenarios?.length ? s.scenarios.map((id) => `<span class="mono">${esc(id)}</span>`).join("<br>") : esc(s.reason ?? "")}</td>
        <td class="st">${s.status === "published" ? `<a href="${esc(s.pr)}">Approved · PR opened</a>` : s.status === "validated" ? "Approved · passes on QA" : "Not approved"}</td></tr>`,
      )
      .join("")}</tbody></table></section>`;
}

function raceControl(m: Model) {
  const msgs: [string, string][] = [[m.started, `Green light. ${m.tickets.length} cars on the grid`]];
  for (const t of m.tickets) {
    if (!t.started) msgs.push([t.finishedAt, `Car ${t.key} did not start — ${t.outcome === "no-pr" ? "no pull request linked" : "PR not deployed to QA"}`]);
    for (const b of t.bugs) msgs.push([b.at, `Incident involving car ${t.key} — ${b.scenario} — ${b.verdict}. Decision ${b.key}`]);
    if (t.sonar?.status === "ERROR") msgs.push([t.finishedAt, `Car ${t.key} fails technical inspection (SonarQube)`]);
    if (t.started) msgs.push([t.finishedAt, `Car ${t.key} ${t.outcome === "passed" ? "takes the chequered flag — moved to ${W.passed}" : t.outcome === "failed" ? "retires — returned to ${W.failed}" : "under investigation — left for a human"}`]);
  }
  for (const s of m.suite.filter((s) => s.scenarios?.length)) msgs.push([m.finished, `Tirion adds ${s.scenarios.length} scenario(s) for ${s.ticket}`]);
  msgs.push([m.finished, "Chequered flag"]);
  return `<section><h2>Race control messages</h2><ol class="rc">${msgs.map(([t, msg]) => `<li><span class="mono">${hhmm(t)}</span>${esc(msg)}</li>`).join("")}</ol></section>`;
}

function standings(m: Model) {
  if (m.history.length < 2) return "";
  return `<section><h2>Championship <small>last ${m.history.length} nights</small></h2><table class="cls"><thead><tr><th>Night</th><th class="n">Tested</th><th class="n">Done</th><th class="n">Bugs filed</th></tr></thead><tbody>
    ${m.history.map((h) => `<tr><td class="mono">${new Date(h.date).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })} ${hhmm(h.date)}</td><td class="n mono">${h.tested}</td><td class="n mono">${h.done}</td><td class="n mono">${h.bugs}</td></tr>`).join("")}
    </tbody></table></section>`;
}

export function renderF1(m: Model) {
  K = keyLinker(m);
  W = m.words;
  const raceMs = new Date(m.finished).getTime() - new Date(m.started).getTime();
  const classified = m.tickets.filter((t) => t.outcome === "passed").length;
  const decisions = m.tickets.flatMap((t) => t.bugs.map((b) => [b, t] as const));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Alfred Grand Prix · ${esc(longDate(m.started))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Titillium+Web:wght@400;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
:root{--paper:#F7F6F2;--ink:#15151E;--muted:#6B6B76;--rule:#D8D6CF;--red:#E10600;--green:#1E9E57;--yellow:#D6A400;--grey:#A9A9B2}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 "Titillium Web",system-ui,sans-serif}
main{max-width:1040px;margin:0 auto;padding:56px 40px 80px}
a{color:inherit;text-decoration-color:var(--rule);text-underline-offset:3px}a:hover{text-decoration-color:var(--red)}
a.key{text-decoration:underline;text-decoration-color:currentColor;text-decoration-thickness:1px;white-space:nowrap}
.mono{font-family:"IBM Plex Mono",ui-monospace,monospace;font-size:.92em}
.mast{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid var(--ink);padding-bottom:14px}
.brand{display:flex;gap:12px;align-items:center;font-weight:700;letter-spacing:.18em;font-size:13px}
.brand b{display:block;width:22px;height:22px;background:var(--red)}
.event{text-align:right;text-transform:uppercase;letter-spacing:.12em;font-size:12px;color:var(--muted)}
.event strong{display:block;color:var(--ink);font-size:22px;letter-spacing:.04em}
.memo{display:grid;grid-template-columns:1fr 1fr;gap:0 48px;padding:18px 0;border-bottom:1px solid var(--rule);font-size:14px}
.memo div{display:grid;grid-template-columns:90px 1fr;padding:3px 0}.memo span{color:var(--muted)}
h1{font-size:34px;font-weight:700;letter-spacing:-.01em;margin:34px 0 6px;text-transform:uppercase}
.lede{color:var(--muted);max-width:720px;margin:0 0 26px}
.facts{display:flex;flex-wrap:wrap;gap:0;border-top:1px solid var(--rule);border-bottom:1px solid var(--rule);margin-bottom:44px}
.facts div{flex:1;min-width:140px;padding:12px 16px 12px 0}.facts div+div{padding-left:16px;border-left:1px solid var(--rule)}
.facts span{display:block;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.facts strong{font:500 22px "IBM Plex Mono",monospace}
section{margin-top:52px}
h2{font-size:13px;letter-spacing:.2em;text-transform:uppercase;margin:0 0 14px;padding-bottom:8px;border-bottom:1px solid var(--ink)}
h2 small{font-size:11px;letter-spacing:.08em;color:var(--muted);text-transform:none;margin-left:10px}
table{width:100%;border-collapse:collapse}
.cls th{font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);font-weight:600;text-align:left;padding:8px 10px 8px 0;border-bottom:1px solid var(--rule)}
.cls td{padding:11px 10px 11px 0;border-bottom:1px solid var(--rule);vertical-align:top}
.cls .n{text-align:right}.cls .drv{font-weight:600}.cls .code{color:var(--muted)}
.cls tr.failed .st,.cls tr.error .st{color:var(--red);font-weight:600}
.cls tr.no-pr,.cls tr.not-deployed{color:var(--muted)}
.cls ul{margin:0;padding-left:16px}
.mk{display:inline-block;width:9px;height:9px;margin-right:3px;background:var(--grey)}
.mk.green{background:var(--green)}.mk.yellow{background:var(--yellow)}.mk.red{background:var(--red)}
.legend{font-size:12px;color:var(--muted);margin:10px 0 0}.legend .mk{margin:0 5px 0 12px}.legend .mk:first-child{margin-left:0}
.decision{padding:22px 0 30px;border-bottom:1px solid var(--rule)}
.decision header{display:flex;justify-content:space-between;font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:13px;margin-bottom:12px}
.decision header span{color:var(--red)}
.doc th{width:150px;text-align:left;vertical-align:top;font-weight:600;color:var(--muted);padding:6px 16px 6px 0;font-size:13px;text-transform:uppercase;letter-spacing:.06em}
.doc td{padding:6px 0}.doc ol{margin:0;padding-left:18px}
figure{margin:18px 0 0 150px}figure img{width:100%;max-height:420px;object-fit:cover;object-position:top;border:1px solid var(--rule);display:block}
figcaption{font-size:12px;color:var(--muted);margin-top:6px}
.rc{list-style:none;margin:0;padding:0;font-family:"IBM Plex Mono",monospace;font-size:13px;text-transform:uppercase}
.rc li{display:grid;grid-template-columns:72px 1fr;padding:7px 0;border-bottom:1px dotted var(--rule)}
.rc li span{color:var(--muted)}
.sign{margin-top:60px;display:grid;grid-template-columns:repeat(3,1fr);gap:32px;font-size:13px}
.sign div{border-top:1px solid var(--ink);padding-top:8px}.sign span{display:block;color:var(--muted);font-size:12px}
.foot{margin-top:28px;font-size:11px;color:var(--muted);word-break:break-all}
@media (max-width:720px){main{padding:32px 16px}.memo{grid-template-columns:1fr}figure{margin-left:0}.doc th{width:110px}.cls{font-size:13px}.cls td:nth-child(8),.cls th:nth-child(8){display:none}.sign{grid-template-columns:1fr}}
</style></head><body><main>
<div class="mast"><div class="brand"><b></b>ALFRED</div><div class="event">Nightly QA run<strong>${esc(String(m.target).toUpperCase())} Grand Prix</strong></div></div>
<div class="memo">
  <div><span>From</span>The Stewards</div><div><span>Document</span><span class="mono" style="color:inherit">${esc(m.id.replace("night-", ""))}</span></div>
  <div><span>To</span>All Teams, Team Managers</div><div><span>Date</span>${esc(longDate(m.started))}</div>
  <div><span>Title</span>Provisional classification</div><div><span>Time</span><span class="mono" style="color:inherit">${hhmm(m.finished)}</span></div>
</div>
<h1>Provisional classification</h1>
<p class="lede">Every ticket marked ${esc(W.ready)} started the night race. Each was tested on staging (${esc(W.base)}) and ${W.mode === "per-pr" ? "its PR preview" : "QA"} (the change), and judged on whether the change broke anything.</p>
<div class="facts">
  <div><span>Lights out</span><strong>${hhmm(m.started)}</strong></div>
  <div><span>Race time</span><strong>${duration(raceMs)}</strong></div>
  <div><span>Classified</span><strong>${classified}/${m.tickets.length}</strong></div>
  <div><span>Decisions</span><strong>${decisions.length}</strong></div>
  <div><span>Scenarios run</span><strong>${m.tickets.reduce((n, t) => n + t.scenarios.length, 0)}</strong></div>
</div>
${classification(m)}
${decisions.length ? `<section><h2>Stewards’ decisions</h2>${decisions.map(([b, t], i) => decision(i + 1, b, t)).join("")}</section>` : ""}
${technical(m)}
${parcFerme(m)}
${raceControl(m)}
${standings(m)}
<div class="sign"><div>Change analyst<span>Omega agent</span></div><div>QA planner<span>Omega agent</span></div><div>Investigator<span>Omega agent</span></div></div>
<p class="foot">Omega runs: ${m.tickets.filter((t) => t.omegaRun).map((t) => `${esc(t.key)} ${esc(t.omegaRun)}`).join(" · ") || "—"}</p>
</main></body></html>`;
}
