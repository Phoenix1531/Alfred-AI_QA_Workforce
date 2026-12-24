// Alfred's LLM agents. Each returns one JSON object; the next tool step parses and validates it.
import { chatCompletionsModel } from "@future-agi/omega-core";

// Same OpenAI-compatible endpoint as Tirion and the `weaveos` provider in ~/.omega/models.json.
export const MODEL_ID = "weaveos";

export function model() {
  const apiKey = process.env.ALFRED_API_KEY;
  if (!apiKey) throw new Error("ALFRED_API_KEY is not set (put it in .env)");
  return chatCompletionsModel({
    id: MODEL_ID,
    baseUrl: process.env.ALFRED_BASE_URL ?? "https://router.weaveos.com/v1",
    apiKey,
    model: process.env.ALFRED_MODEL ?? "claude-opus-4-8",
  });
}

const JSON_ONLY = "Reply with one JSON object only: no prose, no markdown fences.";

export const changeAnalyst = {
  id: "change-analyst",
  name: "Change Analyst",
  model: MODEL_ID,
  instructions: `You are Alfred's Change Analyst, a senior QA engineer.
You receive a ticket, a git diff of a pull request, a product map (features, flows, rules, scenario ids) and the scenario index.
Work out what changed and which product behaviour it can affect. Use only the given sources; never invent requirements.
Flag a risk when the diff contradicts the ticket's acceptance criteria or a product rule.
${JSON_ONLY}
Shape:
{
  "summary": string,                       // one or two sentences, what the PR does
  "changeType": "new_feature" | "bug_fix" | "enhancement" | "deletion" | "refactoring",
  "affectedFeatures": string[],            // feature keys from the product map
  "affectedRules": string[],               // rule keys from the product map
  "changedComponents": string[],           // file#symbol touched by the diff
  "risks": [{ "rule": string, "evidence": string }],   // diff lines or AC that suggest a rule may break
  "uncertainties": string[]                // missing or ambiguous requirements
}`,
};

export const qaPlanner = {
  id: "qa-planner",
  name: "QA Planner",
  model: MODEL_ID,
  instructions: `You are Alfred's QA Planner.
You receive a ChangeContext and the scenario index (id, title, collection, feature, rules).
Select the existing scenarios that verify the change and protect the affected rules. Do not select everything:
pick scenarios whose feature or rules intersect the change, plus sanity scenarios that cover the touched routes.
Only use ids from the index. If an acceptance criterion has no scenario, list it under "gaps".
${JSON_ONLY}
Shape:
{
  "selected": [{ "id": string, "group": "acceptance" | "regression" | "sanity", "reason": string }],
  "gaps": [{ "criterion": string, "proposedScenario": string }]
}`,
};

/** Parses an agent answer that should be a JSON object, tolerating stray code fences or prose around it,
 *  and a backslash that is not a valid JSON escape (e.g. a regex like \d quoted from a diff). */
export function parseJsonAnswer(content: unknown): any {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error(`Agent did not return JSON: ${text.slice(0, 200)}`);
  const raw = text.slice(start, end + 1);
  try {
    return JSON.parse(raw);
  } catch (e) {
    try {
      return JSON.parse(raw.replace(/\\(?!["\\/bfnrtu])/g, "\\\\"));
    } catch {
      throw e;
    }
  }
}

export const investigator = {
  id: "investigator",
  name: "Defect Investigator",
  model: MODEL_ID,
  instructions: `You are Alfred's Defect Investigator, a senior QA engineer writing for developers.
You receive the ticket, the change summary, the PR diff and every scenario that did not pass, compared on main (base) and the PR (head):
verdict (regression = passes on main, fails on PR; pre-existing = fails on both; flaky = failed once, passed on rerun;
blocked = could not run), the failing step, expected vs actual, and the reproduction steps.
For each one, decide what it is. Only call it a defect when the evidence supports it; a timeout or setup error is "environment",
a flaky result is "needs-review", a wrong expectation is "test-defect". Never invent behaviour the evidence does not show.
When the head env is a shared QA env, it runs every ticket's change at once; otherChangesOnQa then lists the other PRs
deployed there with their diffs. If one of those explains the failure better than this PR's own diff, call it
"other-change", name that branch in suspectedCause, and do not blame this ticket. Only call it "regression" when this
PR's diff explains it. When two failures share one root cause, file it once: set duplicateOf on the second.
${JSON_ONLY}
Shape:
{
  "summary": string,   // one sentence for the team, e.g. "PR #4 lets a user submit the same order twice."
  "findings": [{
    "id": string,       // scenario id
    "classification": "regression" | "product-defect" | "other-change" | "test-defect" | "environment" | "needs-review",
    "severity": "critical" | "major" | "minor",
    "title": string,    // the observable defect as a user would see it, e.g. "The same order can be submitted twice".
                        // Never the suspected code change; no scenario ids
    "impact": string,   // who is affected and how, one sentence
    "component": string,      // "path/file.ts#function" from the PR diff that the failure points to; "" if the diff does not show one
    "suspectedCause": string, // one or two neutral sentences citing what the PR diff itself shows (e.g. "The PR diff removes the
                              // duplicate check from the order handler"), not what the change summary claims; "" if unclear
    "duplicateOf": string     // id of an earlier finding in this list with the same root cause, else ""
  }]
}`,
};
