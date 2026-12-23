// Alfred theme: the night as a morning letter from the butler — the ledger, case files, Mr. Fox's inspection.
import { duration, esc, hhmm, longDate, shortSha, type Model, type Ticket } from "./model.js";

const DISPOSITION: Record<string, string> = {
  passed: "Settled — moved to Done",
  failed: "Returned to the workshop",
  "needs-review": "Awaiting your judgement",
  "no-pr": "Never reached me — no pull request",
  "not-deployed": "Not yet in the house — not on QA",
  error: "Interrupted — the run failed",
};

const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const num = (n: number) => words[n] ?? String(n);
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const keys = (ts: Ticket[]) => list(ts.map((t) => `<span class="sc">${esc(t.key)}</span>`));

// A small bat crest, drawn rather than borrowed.
const CREST = `<svg viewBox="0 0 120 48" width="84" aria-hidden="true"><path fill="currentColor" d="M60 9c2 3 3 6 3 9l4-6 1 9c6-9 21-11 33-7-8 3-12 9-11 17-6-6-15-6-19 0-4-6-8-3-11 4-3-7-7-10-11-4-4-6-13-6-19 0 1-8-3-14-11-17 12-4 27-2 33 7l1-9 4 6c0-3 1-6 3-9z"/></svg>`;

function letter(m: Model) {
  const by = (o: string) => m.tickets.filter((t) => t.outcome === o);
  const done = by("passed");
  const back = by("failed");
  const review = by("needs-review");
  const absent = m.tickets.filter((t) => !t.started);
  const p: string[] = [];
  p.push(
    `While the house slept, I attended to the ${num(m.tickets.length)} matter${m.tickets.length === 1 ? "" : "s"} the team left marked Ready for QA, comparing each change on QA against the staging copy of the main line.`,
  );
  const tally: string[] = [];
  if (done.length) tally.push(`${keys(done)} ${done.length === 1 ? "is" : "are"} in good order and now marked Done.`);
  if (back.length) tally.push(`I have sent ${keys(back)} back to the workshop.`);
  if (review.length) tally.push(`I would rather you looked at ${keys(review)} yourself.`);
  if (absent.length) tally.push(`${keys(absent)} never reached my desk.`);
  if (tally.length) p.push(tally.join(" "));
  const fresh = m.bugs.filter((b) => b.created);
  if (m.bugs.length)
    p.push(
      `${fresh.length ? `I have opened ${num(fresh.length)} new case${fresh.length === 1 ? "" : "s"}` : "I have added to the existing cases"}. Each is written up below with the steps to see it for yourself and a photograph of the moment it went wrong. I repeated every failure once before believing it.`,
    );
  else p.push("I found nothing broken. I checked twice, as is my habit.");
  const sonar = m.tickets.filter((t) => t.sonar && t.sonar.status !== "NONE");
  const rejected = sonar.filter((t) => t.sonar!.status === "ERROR");
  if (sonar.length)
    p.push(
      rejected.length
        ? `Mr. Fox has objected to the workmanship of ${keys(rejected)}; his notes are attached.`
        : "Mr. Fox inspected the code itself and found nothing to object to.",
    );
  const added = m.suite.flatMap((s) => s.scenarios ?? []);
  if (added.length)
    p.push(`I have also taken the liberty of adding ${num(added.length)} new check${added.length === 1 ? "" : "s"} to our records, so these matters are looked after every night from now on.`);
  return p.map((x) => `<p>${x}</p>`).join("");
}

function ledger(m: Model) {
  return `<section><h2>The ledger</h2><table class="ledger"><thead><tr><th>Matter</th><th>Concerning</th><th>Disposition</th><th class="r">Time</th></tr></thead><tbody>
    ${m.tickets
      .map(
        (t) => `<tr class="${t.outcome}"><td class="sc"><a href="${esc(t.url)}">${esc(t.key)}</a></td>
        <td>${esc(t.summary)}${t.pr ? ` <a class="muted" href="${esc(t.pr.url)}">PR&nbsp;${t.pr.number}</a>` : ""}</td>
        <td class="disp">${DISPOSITION[t.outcome] ?? esc(t.outcome)}${t.bugs.length ? ` — ${t.bugs.map((b) => `<a href="${esc(b.url)}">${esc(b.key)}</a>`).join(", ")}` : ""}</td>
        <td class="r num">${t.started ? duration(t.ms) : "—"}</td></tr>`,
      )
      .join("")}</tbody></table></section>`;
}

function caseFile(n: number, b: Model["bugs"][number]) {
  const regression = b.verdict === "regression";
  const letterOf = String.fromCharCode(64 + n);
  return `<article class="case">
    <p class="caseno">Case No. <a href="${esc(b.url)}">${esc(b.key)}</a> · concerning ${esc(b.ticket)}${b.pr ? `, pull request ${b.pr}` : ""} · ${esc(b.severity)}</p>
    <h3>${esc(b.title)}</h3>
    <p>${
      regression
        ? `The main line behaves properly on staging (${shortSha(b.shas?.base)}); with the change on QA (${shortSha(b.shas?.head)}) it does not. It happened again when I tried a second time.`
        : `This fails on staging and on QA alike, so the present change is not to blame. I have filed it so it is not forgotten.`
    }${b.impact ? ` ${esc(b.impact)}` : ""}</p>
    ${b.steps.length ? `<h4>To see it for yourself</h4><ol>${b.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : ""}
    ${
      b.failure
        ? `<div class="pair"><div><h4>What ought to happen</h4><p class="num">${esc(JSON.stringify(b.failure.expected))}</p></div><div><h4>What I found</h4><p class="num">${esc(JSON.stringify(b.failure.actual))}</p></div></div>`
        : ""
    }
    ${b.cause ? `<h4>My suspicion</h4><p>${esc(b.cause)}</p>` : ""}
    ${b.screenshot ? `<figure><img src="${b.screenshot}" alt="Photograph of QA at the failing step of ${esc(b.scenario)}"><figcaption>Exhibit ${letterOf} — QA${b.failure ? `, step ${b.failure.step}` : ""}: ${esc(b.failure?.message ?? b.scenario)}</figcaption></figure>` : ""}
  </article>`;
}

function fox(m: Model) {
  const rows = m.tickets.filter((t) => t.sonar);
  if (!rows.length) return "";
  const verdict: Record<string, string> = { OK: "Sound", ERROR: "Not up to standard", PENDING: "Not yet examined", NONE: "Not examined" };
  return `<section><h2>From Mr. Fox’s workshop</h2><p class="intro">SonarQube’s inspection of each pull request’s code.</p>
    <table class="ledger"><tbody>${rows
      .map((t) => {
        const s = t.sonar!;
        const notes = [...s.failedConditions.map((c: any) => `${c.metric}: ${c.actual} against a limit of ${c.threshold}`), ...s.issues.map((i: any) => `${i.message} (${i.where})`)];
        return `<tr class="${s.status === "ERROR" ? "failed" : ""}"><td class="sc">${esc(t.key)}</td><td>${t.pr ? `Pull request ${t.pr.number}` : ""}</td>
          <td class="disp"><a href="${esc(s.url)}">${verdict[s.status] ?? s.status}</a>${notes.length ? `<ul>${notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</td></tr>`;
      })
      .join("")}</tbody></table></section>`;
}

function archive(m: Model) {
  if (!m.suite.length) return "";
  return `<section><h2>Additions to the archive</h2><p class="intro">New regression checks written overnight by Tirion; kept only because they pass on QA.</p><ul class="plain">
    ${m.suite
      .map((s) =>
        s.scenarios?.length
          ? `<li><span class="sc">${esc(s.ticket)}</span> — ${s.scenarios.map((id) => `<span class="num">${esc(id)}</span>`).join(", ")}${s.status === "published" && s.pr ? ` · <a href="${esc(s.pr)}">for your approval</a>` : ""}</li>`
          : `<li><span class="sc">${esc(s.ticket)}</span> — nothing worth keeping${s.reason ? `: ${esc(s.reason)}` : ""}</li>`,
      )
      .join("")}</ul></section>`;
}

export function renderAlfred(m: Model) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>A morning briefing · ${esc(longDate(m.started))}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=EB+Garamond:ital,wght@0,400;0,500;1,400&display=swap" rel="stylesheet">
<style>
:root{--paper:#F3EEE4;--sheet:#FBF8F2;--ink:#221F1B;--muted:#77705F;--rule:#D9CFBE;--ox:#7A2323}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:18px/1.65 "EB Garamond",Georgia,serif}
main{max-width:780px;margin:48px auto;background:var(--sheet);padding:72px 84px 64px;box-shadow:0 1px 0 var(--rule),0 0 0 1px var(--rule)}
a{color:inherit;text-decoration-color:var(--rule);text-underline-offset:3px}a:hover{text-decoration-color:var(--ox)}
.sc{font-variant:small-caps;letter-spacing:.06em;font-feature-settings:"smcp","c2sc"}
.num{font-variant-numeric:tabular-nums lining-nums}
.muted{color:var(--muted)}
.head{text-align:center;color:var(--ink)}
.head svg{color:var(--ink);opacity:.88}
.house{font:600 13px "Cormorant Garamond",serif;letter-spacing:.42em;margin:10px 0 2px}
.addr{font-size:13px;color:var(--muted);letter-spacing:.08em}
hr{border:0;border-top:1px solid var(--rule);margin:30px 0}
.date{text-align:right;font-style:italic;color:var(--muted);margin:0 0 28px}
h1{font:italic 500 38px/1.1 "Cormorant Garamond",serif;margin:0 0 26px;letter-spacing:.01em}
.salute{margin:0 0 14px}
.body p{margin:0 0 14px;text-align:justify;hyphens:auto}
section{margin-top:44px}
h2{font:600 14px "Cormorant Garamond",serif;letter-spacing:.32em;text-transform:uppercase;text-align:center;margin:0 0 18px}
h2::before,h2::after{content:"—";color:var(--rule);margin:0 14px;letter-spacing:0}
.intro{text-align:center;font-style:italic;color:var(--muted);margin:-8px 0 18px;font-size:16px}
table{width:100%;border-collapse:collapse;font-size:16px}
.ledger th{font-weight:500;font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:var(--muted);text-align:left;padding:0 12px 8px 0;border-bottom:1px solid var(--ink)}
.ledger td{padding:12px 12px 12px 0;border-bottom:1px solid var(--rule);vertical-align:top}
.ledger .r{text-align:right;padding-right:0}
.ledger .disp{font-style:italic}.ledger .disp a{white-space:nowrap}
.ledger tr.failed .disp{color:var(--ox)}
.ledger tr.no-pr,.ledger tr.not-deployed{color:var(--muted)}
.ledger ul{margin:6px 0 0;padding-left:18px;font-style:normal;font-size:15px}
.case{padding:30px 0 34px;border-bottom:1px solid var(--rule)}
.case:last-child{border-bottom:0}
.caseno{font-size:13px;letter-spacing:.16em;text-transform:uppercase;color:var(--ox);margin:0 0 6px}
.case h3{font:italic 500 28px/1.2 "Cormorant Garamond",serif;margin:0 0 14px}
.case h4{font:600 13px "Cormorant Garamond",serif;letter-spacing:.22em;text-transform:uppercase;color:var(--muted);margin:20px 0 6px}
.case ol{margin:0;padding-left:22px}.case ol li{margin:2px 0}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:28px}.pair p{font-size:24px;margin:0}
figure{margin:24px 0 0;padding:10px;background:#fff;border:1px solid var(--rule);transform:rotate(-.4deg)}
figure img{width:100%;max-height:460px;object-fit:cover;object-position:top;display:block;filter:sepia(.12) contrast(.98)}
figcaption{font-style:italic;font-size:14px;color:var(--muted);margin-top:8px;text-align:center}
.plain{list-style:none;padding:0;margin:0}.plain li{padding:8px 0;border-bottom:1px solid var(--rule)}
.close{margin-top:48px}
.close p{margin:0 0 6px}
.sig{font:italic 500 40px "Cormorant Garamond",serif;margin:10px 0 0}
.ps{margin-top:34px;font-size:14px;color:var(--muted)}
.ps code{font:12px ui-monospace,monospace;word-break:break-all}
@media (max-width:720px){main{margin:0;padding:40px 18px;box-shadow:none}body{font-size:17px}.pair{grid-template-columns:1fr;gap:8px}.ledger td:nth-child(4),.ledger th:nth-child(4){display:none}h1{font-size:30px}}
</style></head><body><main>
<div class="head">${CREST}<div class="house">WAYNE MANOR</div><div class="addr">1007 Mountain Drive · Gotham</div></div>
<hr>
<p class="date">${esc(longDate(m.finished))}, ${hhmm(m.finished)}</p>
<h1>A morning briefing</h1>
<p class="salute">Master Wayne,</p>
<div class="body">${letter(m)}</div>
${ledger(m)}
${m.bugs.length ? `<section><h2>Case files</h2>${m.bugs.map((b, i) => caseFile(i + 1, b)).join("")}</section>` : ""}
${fox(m)}
${archive(m)}
<div class="close"><p>Your tea is on the desk, and the cases are filed in Jira should you wish to read them there.</p><p>I remain, as ever, at your service.</p><p class="sig">Alfred</p></div>
<p class="ps">P.S. The night ran from ${hhmm(m.started)} to ${hhmm(m.finished)}. My working notes are kept in Omega: ${m.tickets.filter((t) => t.omegaRun).map((t) => `<span class="sc">${esc(t.key)}</span> <code>${esc(t.omegaRun)}</code>`).join(" · ") || "none"}.</p>
</main></body></html>`;
}
