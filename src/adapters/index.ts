// Picks the adapters alfred.yaml asks for. Each is created once per process.
import type { Project } from "../config.js";
import type { CodeHost, EnvProvider, Notifier, QualityGate, Tracker } from "../ports.js";
import { azureBoards, azureRepos } from "./azure-devops.js";
import { githubHost } from "./code/github.js";
import { localEnvs } from "./env/local.js";
import { cloudflarePages, netlify, previewEnvs, vercel } from "./env/previews.js";
import { staticEnvs } from "./env/static.js";
import { slack, teams } from "./notify/chat.js";
import { sonarGate } from "./quality/sonar.js";
import { githubIssues } from "./tracker/github-issues.js";
import { jiraTracker } from "./tracker/jira.js";
import { linearTracker } from "./tracker/linear.js";

export type Platform = { tracker: Tracker; codeHost: CodeHost; envs: EnvProvider; quality?: QualityGate; notifiers: Notifier[] };

let cached: Platform | undefined;

export function platform(project: Project): Platform {
  if (cached) return cached;
  const c = project.config;
  const tracker = {
    jira: () => jiraTracker(c.tracker),
    "azure-boards": () => azureBoards(c.tracker),
    "github-issues": () => githubIssues(c.tracker),
    linear: () => linearTracker(c.tracker),
  }[c.tracker.type]();
  const codeHost = { github: () => githubHost(c.codeHost), "azure-repos": () => azureRepos(c.codeHost) }[c.codeHost.type]();
  const envs = {
    static: () => staticEnvs(project),
    local: () => localEnvs(project),
    vercel: () => previewEnvs(project, vercel(c.envs.vercel!), "Vercel"),
    netlify: () => previewEnvs(project, netlify(c.envs.netlify!), "Netlify"),
    "cloudflare-pages": () => previewEnvs(project, cloudflarePages(c.envs.cloudflare!), "Cloudflare Pages"),
  }[c.envs.provider]();
  const notifiers = (c.notify ?? [{ type: "tracker" }]).map((n): Notifier => {
    if (n.type === "slack") return slack(n.webhookEnv ?? "SLACK_WEBHOOK_URL");
    if (n.type === "teams") return teams(n.webhookEnv ?? "TEAMS_WEBHOOK_URL");
    return trackerNotifier(tracker);
  });
  cached = { tracker, codeHost, envs, quality: c.quality && sonarGate(c.quality), notifiers };
  return cached;
}

/** The night report as an item in the tracker itself (a Jira issue, a work item…), when the tracker can hold one. */
function trackerNotifier(tracker: Tracker): Notifier {
  return {
    name: tracker.name,
    async nightReport(m, nightDir, reportUrl) {
      return tracker.postReport?.(m, nightDir, reportUrl);
    },
    check: async () => `report posted to ${tracker.name}`,
  };
}
