// shortcut: not used yet — the Atlassian MCP server refuses API-token calls on this site ("isn't explicitly granted").
// Swap src/integrations/jira.ts back to this once `pnpm jira:check` passes on MCP.
// Jira through Atlassian's official Remote MCP server, authenticated with a personal API token.
// Needs "API token" auth enabled by the org admin in the Rovo MCP server settings.
import { McpHttpClient } from "@future-agi/omega-core";

export const ATLASSIAN_MCP_URL = "https://mcp.atlassian.com/v2/mcp";

export function jiraClient() {
  const missing = ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN", "JIRA_PROJECT_KEY"].filter((k) => !process.env[k]);
  if (missing.length) throw new Error(`Missing in .env: ${missing.join(", ")}`);
  const basic = Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
  return new McpHttpClient({ url: ATLASSIAN_MCP_URL, headers: { Authorization: `Basic ${basic}` } });
}

/** Calls an MCP tool and returns its text content parsed as JSON when possible. */
export async function call(client: McpHttpClient, tool: string, args: Record<string, any>): Promise<any> {
  const res: any = await client.callTool(tool, args);
  const text = (res.content ?? []).map((c: any) => c.text ?? "").join("");
  if (res.isError) throw new Error(`${tool} failed: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
