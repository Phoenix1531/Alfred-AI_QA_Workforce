// The morning report: an F1-style race report of one Alfred nightly QA run, as a single self-contained HTML file.
// Usage: pnpm alfred:report [runs/night-<ts>] — defaults to the latest night; writes report.html next to night.json.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Lap = any;

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const fmtTime = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

// Race status per ticket outcome, F1 style.
const STATUS: Record<string, { tag: string; label: string; cls: string }> = {
  passed: { tag: "FIN", label: "Finished · moved to Done", cls: "fin" },
  failed: { tag: "DNF", label: "Retired · bugs found, back to In Progress", cls: "dnf" },
  "needs-review": { tag: "INV", label: "Under investigation · needs a human", cls: "inv" },
  "no-pr": { tag: "DNS", label: "Did not start · no PR linked", cls: "dns" },
  "not-deployed": { tag: "DNS", label: "Did not start · PR not deployed to QA", cls: "dns" },
  error: { tag: "ERR", label: "Mechanical failure · run error", cls: "dns" },
};
const started = (l: any) => !["no-pr", "not-deployed"].includes(l.outcome);
const ORDER = ["passed", "needs-review", "failed", "error", "not-deployed", "no-pr"];

// Sector colours like F1 timing: green = clean, purple = new coverage, yellow = caution, red = failure.
const SECTOR: Record<string, string> = { ok: "green", regression: "red", "pre-existing": "yellow", flaky: "yellow", blocked: "grey", "needs-review": "yellow" };

function shot(path?: string) {
  if (!path || !existsSync(path)) return "";
  return `<img class="shot" alt="Failure screenshot" src="data:image/png;base64,${readFileSync(path).toString("base64")}">`;
}

function standings(nightDir: string) {
  const runs = join(nightDir, "..");
  return readdirSync(runs)
    .filter((d) => d.startsWith("night-") && existsSync(join(runs, d, "night.json")))
    .sort()
    .slice(-6)
    .map((d) => {
      const n = JSON.parse(readFileSync(join(runs, d, "night.json"), "utf8"));
      const laps: Lap[] = n.laps;
      return {
        date: new Date(n.started).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
        tested: laps.filter(started).length,
        done: laps.filter((l) => l.outcome === "passed").length,
        bugs: laps.flatMap((l) => l.bugs ?? []).filter((b: any) => b.created).length,
        scenarios: (n.suite ?? []).flatMap((s: any) => (s.status === "published" || s.status === "validated" ? s.scenarios : [])).length,
      };
    });
}

export function renderReport(night: any, nightDir: string): string {
  const laps: Lap[] = [...night.laps].sort((a, b) => ORDER.indexOf(a.outcome) - ORDER.indexOf(b.outcome) || a.ms - b.ms);
  const bugs = laps.flatMap((l) => (l.bugs ?? []).map((b: any) => ({ ...b, ticket: l.ticket, site: l.url && new URL(l.url).origin })));
  const newBugs = bugs.filter((b) => b.created !== false);
  const suite: any[] = night.suite ?? [];
  const added = suite.flatMap((s) => (s.status === "published" || s.status === "validated" ? s.scenarios : []));
  const count = (o: string) => laps.filter((l) => l.outcome === o).length;
  const raceMs = new Date(night.finished).getTime() - new Date(night.started).getTime();
  const podium = laps.filter((l) => l.outcome === "passed").slice(0, 3);
  const champ = standings(nightDir);

  const tiles = [
    ["Laps", laps.filter(started).length, "tickets tested"],
    ["Finished", count("passed"), "moved to Done"],
    ["DNF", count("failed"), "sent back with bugs"],
    ["Penalties", bugs.length, `${newBugs.length} new bug${newBugs.length === 1 ? "" : "s"} filed`],
    ["Pit stops", added.length, "scenarios added by Tirion"],
    ["Race time", fmtTime(raceMs), `${clock(night.started)} → ${clock(night.finished)}`],
  ];

  const tower = laps
    .map((l, i) => {
      const st = STATUS[l.outcome] ?? STATUS.error;
      const sectors = (l.comparison ?? []).map((c: any) => `<i class="sec ${SECTOR[c.verdict] ?? "grey"}" title="${esc(c.id)}: ${esc(c.verdict)}"></i>`).join("");
      return `<a class="row ${st.cls}" href="#${esc(l.ticket)}" style="--i:${i}">
        <span class="pos">${i + 1}</span><span class="bar"></span>
        <span class="drv"><b>${esc(l.ticket)}</b><small>${esc(l.summary)}</small></span>
        <span class="sectors">${sectors || '<i class="sec grey"></i>'}</span>
        <span class="time">${started(l) ? fmtTime(l.ms) : "—"}</span>
        <span class="tag">${st.tag}</span></a>`;
    })
    .join("");

  const cars = laps
    .map((l) => {
      const st = STATUS[l.outcome] ?? STATUS.error;
      const rows = (l.comparison ?? [])
        .map(
          (c: any) => `<tr class="${SECTOR[c.verdict] ?? "grey"}"><td><i class="sec ${SECTOR[c.verdict] ?? "grey"}"></i></td>
            <td>${esc(c.title ?? c.id)}<small>${esc(c.id)}</small></td><td class="mono">${esc(c.base)}</td><td class="mono">${esc(c.head)}</td>
            <td><span class="pill ${SECTOR[c.verdict] ?? "grey"}">${esc(c.verdict)}</span></td></tr>`,
        )
        .join("");
      const failures = (l.comparison ?? []).filter((c: any) => c.failure && c.verdict !== "ok");
      const pens = (l.bugs ?? [])
        .map(
          (b: any) => `<li><span class="flag">🚩</span><a href="${esc(new URL(l.url).origin)}/browse/${esc(b.key)}">${esc(b.key)}</a>
            <span class="pill ${b.severity === "critical" ? "red" : "yellow"}">${esc(b.severity ?? "major")}</span> ${esc(b.title ?? b.scenario)}
            ${b.created === false ? '<small>(already reported)</small>' : ""}</li>`,
        )
        .join("");
      return `<section class="car ${st.cls}" id="${esc(l.ticket)}">
        <header><div><span class="tag">${st.tag}</span><h3><a href="${esc(l.url)}">${esc(l.ticket)}</a> ${esc(l.summary)}</h3>
        <p class="muted">${esc(st.label)}${l.pr ? ` · <a href="${esc(l.pr.url)}">PR #${l.pr.number}</a>` : ""}${started(l) ? ` · lap ${fmtTime(l.ms)}` : ""}</p></div></header>
        ${l.investigation?.summary ? `<blockquote class="radio"><span>📻 Team radio</span>${esc(l.investigation.summary)}</blockquote>` : ""}
        ${rows ? `<table><thead><tr><th></th><th>Scenario</th><th>main</th><th>PR</th><th>Verdict</th></tr></thead><tbody>${rows}</tbody></table>` : ""}
        ${pens ? `<ul class="pens">${pens}</ul>` : ""}
        ${failures.map((c: any) => `<figure><figcaption>${esc(c.id)} · step ${c.failure.step}: ${esc(c.failure.message)}</figcaption>${shot(c.screenshot)}</figure>`).join("")}
      </section>`;
    })
    .join("");

  const ticker = [
    `🟢 LIGHTS OUT — ${laps.length} tickets on the grid`,
    ...bugs.map((b) => `🚩 ${b.ticket}: ${b.key} ${b.severity?.toUpperCase() ?? ""} — ${b.title ?? b.scenario}`),
    ...laps.filter((l) => l.outcome === "passed").map((l) => `🏁 ${l.ticket} takes the chequered flag — moved to Done`),
    ...laps.filter((l) => l.outcome === "no-pr").map((l) => `⚫ ${l.ticket} did not start — no pull request linked`),
    ...laps.filter((l) => l.outcome === "not-deployed").map((l) => `⚫ ${l.ticket} did not start — PR #${l.pr?.number} not deployed to QA`),
    ...suite.filter((s) => s.scenarios?.length).map((s) => `🔧 Pit stop: Tirion fitted ${s.scenarios.length} new scenario(s) for ${s.ticket}`),
  ];

  const pit = suite.length
    ? suite
        .map(
          (s) => `<li><b>${esc(s.ticket)}</b> <span class="pill ${s.status === "rejected" ? "red" : "purple"}">${esc(s.status)}</span>
          ${(s.scenarios ?? []).map((id: string) => `<code>${esc(id)}</code>`).join(" ")}
          ${s.pr ? ` · <a href="${esc(s.pr)}">suite PR</a>` : ""}${s.reason ? `<small>${esc(s.reason.replace(/\s*Evidence:[\s\S]*/, "").split(/(?=FAIL|BLOCKED)/).slice(0, 2).join(" ").slice(0, 220))}</small>` : ""}</li>`,
        )
        .join("")
    : '<li class="muted">No suite changes tonight.</li>';

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Alfred Grand Prix</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Titillium+Web:wght@400;600;700;900&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet">
<style>
:root{--bg:#0a0a0d;--panel:#14141a;--line:#262631;--text:#f2f2f5;--muted:#8b8b99;--red:#e10600;--green:#22c55e;--purple:#a855f7;--yellow:#facc15;--grey:#52525b;--font:"Titillium Web",system-ui,sans-serif;--mono:"JetBrains Mono",ui-monospace,monospace}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--text);font-family:var(--font);
 background-image:repeating-linear-gradient(45deg,#0f0f13 0 2px,transparent 2px 6px),repeating-linear-gradient(-45deg,#0f0f13 0 2px,transparent 2px 6px)}
a{color:inherit}.muted,small{color:var(--muted)}small{display:block;font-size:.78rem}.mono,.time{font-family:var(--mono)}
.wrap{max-width:1180px;margin:0 auto;padding:24px 16px 64px}
.hero{position:relative;border-bottom:4px solid var(--red);padding:28px 0 20px;display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap}
.hero h1{margin:0;font-weight:900;font-size:clamp(2rem,6vw,3.6rem);line-height:.95;letter-spacing:-.02em;text-transform:uppercase;font-style:italic}
.hero h1 span{color:var(--red)}.hero p{margin:6px 0 0;color:var(--muted);text-transform:uppercase;letter-spacing:.12em;font-size:.85rem}
.lights{display:flex;gap:10px;padding:10px 14px;background:#000;border-radius:10px;border:1px solid var(--line)}
.lights i{width:26px;height:26px;border-radius:50%;background:var(--red);box-shadow:0 0 18px var(--red);animation:out .2s 2.4s forwards}
.lights i:nth-child(2){animation-delay:2.45s}.lights i:nth-child(3){animation-delay:2.5s}.lights i:nth-child(4){animation-delay:2.55s}.lights i:nth-child(5){animation-delay:2.6s}
@keyframes out{to{background:#1d1d22;box-shadow:none}}
.ticker{overflow:hidden;background:var(--red);color:#fff;font-weight:700;text-transform:uppercase;letter-spacing:.06em;margin:18px 0;border-radius:4px}
.ticker div{display:inline-block;white-space:nowrap;padding:8px 0;animation:scroll 40s linear infinite}
.ticker span{padding:0 28px}@keyframes scroll{from{transform:translateX(0)}to{transform:translateX(-50%)}}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.tile{background:var(--panel);border:1px solid var(--line);border-top:3px solid var(--red);padding:12px 14px;border-radius:6px}
.tile b{display:block;font-size:2.2rem;font-weight:900;line-height:1;font-style:italic}.tile span{text-transform:uppercase;letter-spacing:.1em;font-size:.75rem;color:var(--muted)}
.grid{display:grid;grid-template-columns:minmax(0,420px) minmax(0,1fr);gap:20px;margin-top:22px;align-items:start}
@media (max-width:900px){.grid{grid-template-columns:1fr}}
h2{text-transform:uppercase;font-style:italic;font-weight:900;letter-spacing:.04em;font-size:1.1rem;margin:28px 0 10px;display:flex;align-items:center;gap:10px}
h2::before{content:"";width:6px;height:18px;background:var(--red);transform:skew(-15deg)}
.tower{background:#000c;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.tower .head{background:var(--red);padding:8px 12px;font-weight:900;font-style:italic;text-transform:uppercase;letter-spacing:.08em}
.row{display:grid;grid-template-columns:28px 5px minmax(0,1fr) auto 48px 40px;gap:8px;align-items:center;padding:9px 12px;border-top:1px solid var(--line);text-decoration:none;
 animation:in .4s calc(2.8s + var(--i) * .12s) backwards}.row:hover{background:#ffffff0d}
@keyframes in{from{transform:translateX(-12px)}to{transform:none}}
.pos{font-weight:900;font-size:1.1rem;text-align:center}.bar{height:26px;border-radius:2px;background:var(--grey)}
.fin .bar{background:var(--green)}.dnf .bar{background:var(--red)}.inv .bar{background:var(--yellow)}
.drv b{font-weight:700}.drv small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sectors{display:flex;gap:3px}.sec{display:inline-block;width:14px;height:6px;border-radius:2px;background:var(--grey)}
.sec.green{background:var(--green)}.sec.red{background:var(--red)}.sec.yellow{background:var(--yellow)}.sec.purple{background:var(--purple)}
.tag{font-family:var(--mono);font-size:.75rem;font-weight:700;text-align:center;padding:2px 4px;border-radius:3px;background:#2a2a33}
.fin .tag{background:var(--green);color:#000}.dnf .tag{background:var(--red)}.inv .tag{background:var(--yellow);color:#000}
.podium{display:flex;align-items:flex-end;justify-content:center;gap:8px;margin-top:16px}
.podium div{background:var(--panel);border:1px solid var(--line);text-align:center;padding:10px;width:31%;border-radius:6px 6px 0 0}
.podium div:nth-child(1){height:110px}.podium div:nth-child(2){height:140px;border-color:var(--yellow)}.podium div:nth-child(3){height:90px}
.podium b{display:block;font-size:1.6rem;font-weight:900;font-style:italic}
.car{background:var(--panel);border:1px solid var(--line);border-left:5px solid var(--grey);border-radius:8px;padding:16px 18px;margin-bottom:14px}
.car.fin{border-left-color:var(--green)}.car.dnf{border-left-color:var(--red)}.car.inv{border-left-color:var(--yellow)}
.car h3{margin:6px 0 2px;font-size:1.2rem}.car h3 a{color:var(--red);text-decoration:none;font-weight:900}.car p{margin:0}
.radio{margin:12px 0;padding:10px 14px;border-left:3px solid var(--purple);background:#a855f714;font-style:italic}
.radio span{display:block;font-style:normal;font-size:.72rem;text-transform:uppercase;letter-spacing:.12em;color:var(--purple);margin-bottom:2px}
table{width:100%;border-collapse:collapse;margin-top:8px;font-size:.92rem}th{text-align:left;color:var(--muted);font-weight:600;font-size:.72rem;text-transform:uppercase;letter-spacing:.08em;padding:4px 6px}
td{padding:7px 6px;border-top:1px solid var(--line);vertical-align:top}
.pill{font-family:var(--mono);font-size:.72rem;padding:2px 7px;border-radius:99px;background:#2a2a33;white-space:nowrap}
.pill.green{background:#22c55e26;color:var(--green)}.pill.red{background:#e1060030;color:#ff5a52}.pill.yellow{background:#facc1526;color:var(--yellow)}.pill.purple{background:#a855f726;color:var(--purple)}
.pens{list-style:none;padding:0;margin:12px 0 0}.pens li{padding:8px 10px;background:#e1060014;border:1px solid #e1060040;border-radius:6px;margin-top:6px}
.pens a{font-weight:700;color:#ff5a52}
figure{margin:12px 0 0}figcaption{font-size:.8rem;color:var(--muted);margin-bottom:6px;font-family:var(--mono)}
.shot{width:100%;max-height:260px;object-fit:cover;object-position:top;border-radius:6px;border:1px solid var(--line)}
.pit{list-style:none;padding:0;margin:0}.pit li{background:var(--panel);border:1px solid var(--line);border-left:5px solid var(--purple);padding:10px 14px;border-radius:6px;margin-bottom:8px}
code{font-family:var(--mono);font-size:.8rem;background:#a855f71f;color:#d8b4fe;padding:1px 6px;border-radius:4px}
.champ{width:100%}.champ td,.champ th{text-align:right}.champ td:first-child,.champ th:first-child{text-align:left}
footer{margin-top:40px;color:var(--muted);font-size:.8rem;text-align:center}
@media (prefers-reduced-motion:reduce){*{animation:none!important}.lights i{background:#1d1d22;box-shadow:none}}
</style></head><body><div class="wrap">
<div class="hero"><div><p>Alfred nightly QA run · ${esc(new Date(night.started).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }))}</p>
<h1>Alfred <span>Grand Prix</span></h1><p>Circuit: ${esc(night.target === "flexfit" ? "FlexFit Studio" : night.target)} · ${laps.length} on the grid</p></div>
<div class="lights" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div></div>
<div class="ticker" aria-label="Race control"><div>${[...ticker, ...ticker].map((t) => `<span>${esc(t)}</span>`).join("")}</div></div>
<div class="tiles">${tiles.map(([k, v, s]) => `<div class="tile"><span>${k}</span><b>${v}</b><small>${esc(s)}</small></div>`).join("")}</div>
<div class="grid"><div>
<h2>Timing tower</h2><div class="tower"><div class="head">Classification</div>${tower}</div>
${podium.length ? `<h2>Podium</h2><div class="podium">${[podium[1], podium[0], podium[2]].map((l) => (l ? `<div><b>${esc(l.ticket)}</b><small>${esc(l.summary)}</small></div>` : "<div></div>")).join("")}</div>` : ""}
<h2>Pit lane · suite updates</h2><ul class="pit">${pit}</ul>
<h2>Championship</h2><table class="champ"><thead><tr><th>Night</th><th>Tested</th><th>Done</th><th>New bugs</th><th>Scenarios</th></tr></thead>
<tbody>${champ.map((c) => `<tr><td>${esc(c.date)}</td><td>${c.tested}</td><td>${c.done}</td><td>${c.bugs}</td><td>${c.scenarios}</td></tr>`).join("")}</tbody></table>
</div><div><h2>Race report</h2>${cars}</div></div>
<footer>Generated by Alfred · orchestrated by Omega · tests by Playwright · suite by Tirion · ${esc(night.id)}</footer>
</div></body></html>`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const runs = "runs";
  const nightDir =
    process.argv[2] ??
    join(runs, readdirSync(runs).filter((d) => d.startsWith("night-") && existsSync(join(runs, d, "night.json"))).sort().at(-1)!);
  const night = JSON.parse(readFileSync(join(nightDir, "night.json"), "utf8"));
  const out = join(nightDir, "report.html");
  writeFileSync(out, renderReport(night, nightDir));
  console.log(`🏁 Race report: ${out}`);
}
