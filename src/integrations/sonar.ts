// SonarQube Cloud quality gate for a pull request, read from the Web API (FlexFit uses Automatic Analysis on GitHub).
// Settings: SONAR_TOKEN in .env, project key in project.yaml (`sonar:`), optional SONAR_URL (default sonarcloud.io).

export type SonarGate = {
  status: "OK" | "ERROR" | "PENDING" | "NONE"; // PENDING: the PR's latest commit is not analysed yet
  url: string;
  analysedSha?: string;
  failedConditions: { metric: string; actual: string; threshold: string }[];
  issues: { severity: string; type: string; message: string; where: string; rule: string }[];
};

const MAX_ISSUES = 10;

async function api(path: string) {
  const res = await fetch(`${process.env.SONAR_URL ?? "https://sonarcloud.io"}/api/${path}`, {
    headers: { authorization: `Basic ${Buffer.from(`${process.env.SONAR_TOKEN}:`).toString("base64")}` },
  });
  if (!res.ok) throw new Error(`Sonar ${path.split("?")[0]} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** Gate result for PR `pr` (number) whose head commit is `headSha`; null when Sonar is not configured. */
export async function prGate(projectKey: string | undefined, pr: number, headSha: string): Promise<SonarGate | null> {
  if (!projectKey || !process.env.SONAR_TOKEN) return null;
  const base = process.env.SONAR_URL ?? "https://sonarcloud.io";
  const url = `${base}/summary/new_code?id=${projectKey}&pullRequest=${pr}`;
  const { pullRequests } = await api(`project_pull_requests/list?project=${encodeURIComponent(projectKey)}`);
  const found = pullRequests.find((p: any) => p.key === String(pr));
  if (!found) return { status: "NONE", url, failedConditions: [], issues: [] };
  const analysedSha: string = found.commit?.sha ?? "";
  if (!analysedSha.startsWith(headSha.slice(0, 7))) return { status: "PENDING", url, analysedSha, failedConditions: [], issues: [] };

  const q = `projectKey=${encodeURIComponent(projectKey)}&pullRequest=${pr}`;
  const { projectStatus } = await api(`qualitygates/project_status?${q}`);
  const { issues } = await api(`issues/search?componentKeys=${encodeURIComponent(projectKey)}&pullRequest=${pr}&resolved=false&ps=${MAX_ISSUES}&s=SEVERITY`);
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
}
