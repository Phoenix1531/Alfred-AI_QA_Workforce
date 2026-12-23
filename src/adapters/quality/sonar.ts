// SonarQube quality gate for a pull request, read from the Web API (SonarQube Cloud or Server).
// Env: SONAR_TOKEN, optional SONAR_URL (default https://sonarcloud.io). Project key: alfred.yaml quality.project.
import type { AlfredConfig } from "../../config.js";
import { http, secret, type Gate, type QualityGate } from "../../ports.js";

const MAX_ISSUES = 10;

export function sonarGate(config: NonNullable<AlfredConfig["quality"]>): QualityGate {
  const base = () => process.env.SONAR_URL ?? "https://sonarcloud.io";
  const key = encodeURIComponent(config.project);
  const api = (path: string) =>
    http("SonarQube", `${base()}/api/${path}`, { headers: { authorization: `Basic ${Buffer.from(`${secret("SONAR_TOKEN", "a SonarQube token with Browse permission")}:`).toString("base64")}` } });

  return {
    name: "SonarQube",
    /** Gate result for the PR; PENDING while its latest commit is not analysed, NONE when Sonar never saw it. */
    async gate(change): Promise<Gate | null> {
      const pr = change.number;
      const url = `${base()}/summary/new_code?id=${config.project}&pullRequest=${pr}`;
      const { pullRequests } = await api(`project_pull_requests/list?project=${key}`);
      const found = pullRequests.find((p: any) => p.key === String(pr));
      if (!found) return { status: "NONE", url, failedConditions: [], issues: [] };
      const analysedSha: string = found.commit?.sha ?? "";
      if (!analysedSha.startsWith(change.headSha.slice(0, 7))) return { status: "PENDING", url, analysedSha, failedConditions: [], issues: [] };

      const { projectStatus } = await api(`qualitygates/project_status?projectKey=${key}&pullRequest=${pr}`);
      const { issues } = await api(`issues/search?componentKeys=${key}&pullRequest=${pr}&resolved=false&ps=${MAX_ISSUES}&s=SEVERITY`);
      return {
        status: projectStatus.status === "ERROR" ? "ERROR" : "OK",
        url,
        analysedSha,
        failedConditions: (projectStatus.conditions ?? [])
          .filter((c: any) => c.status === "ERROR")
          .map((c: any) => ({ metric: c.metricKey, actual: c.actualValue, threshold: c.errorThreshold })),
        issues: issues.map((i: any) => ({
          severity: i.severity,
          type: i.type,
          message: i.message,
          where: `${String(i.component).split(":").pop()}${i.line ? `:${i.line}` : ""}`,
          rule: i.rule,
        })),
      };
    },
    async check() {
      const { projectStatus } = await api(`qualitygates/project_status?projectKey=${key}`);
      return `SonarQube project ${config.project}: main gate ${projectStatus.status}`;
    },
  };
}
