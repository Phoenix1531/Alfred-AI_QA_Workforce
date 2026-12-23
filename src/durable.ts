// Durable Omega runs: every workflow Alfred runs (a ticket's QA job, a Tirion job) is checkpointed after each step
// in .omega/workflow-runs.json under a thread id. If the process dies, the next start finds the thread's last run
// and continues it with Omega's resumeWorkflow from the last checkpoint: finished steps are not run again, only
// the step that was in flight (as in Omega's crash-safe workflow recipe). A thread that already succeeded is returned
// as is. Steps that re-run must be safe to repeat: test data is reset per scenario and Jira writes are deduplicated.
import { createOmega, createWorkflowCheckpointer, FileWorkflowRunStore } from "@future-agi/omega-core";
import { log, stepLogHooks } from "./log.js";

const runStore = () => new FileWorkflowRunStore(".omega/workflow-runs.json");

export async function runDurable(workflow: any, input: object, threadId: string, label: string, providers: any[] = []) {
  const app = createOmega({ providers } as any);
  const stepHooks = stepLogHooks(label);
  const runs: any[] = (await (runStore() as any).listByThread(threadId)) ?? [];
  const [last] = runs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (last?.status === "succeeded") {
    log(`${label} · Omega run ${last.id} already finished before the restart; not repeated`);
    return { ...last.run, resumed: true };
  }
  const checkpoint = last?.run?.checkpoints?.at(-1);
  if (!checkpoint) {
    const out = await app.runWorkflow(workflow, input as any, { threadId, checkpointer: createWorkflowCheckpointer({ store: runStore() }), stepHooks } as any);
    return { ...out, resumed: false };
  }
  const done = (last.run.steps ?? []).map((s: any) => s.nodeId ?? s.id).filter((s: string) => !["input"].includes(s));
  log(`${label} · ↻ resuming Omega run ${last.id} from its last checkpoint; already done: ${done.join(", ") || "nothing"}`);
  // shortcut: a resumed run is not checkpointed again (resumeWorkflow takes no checkpointer), so a second cut during
  // the same resumed run repeats the steps since the first checkpoint; still no finished ticket or bug is repeated.
  const out = await app.resumeWorkflow(workflow, last.input?.input ?? input, {
    checkpoint,
    previousSteps: last.run.steps,
    previousCheckpoints: last.run.checkpoints,
    runId: last.id,
    stepHooks,
  } as any);
  return { ...out, resumed: true };
}
