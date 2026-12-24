// The night's summary in team chat, through incoming webhooks (no bot app needed).
// Slack: an incoming webhook URL. Teams: a Workflows "post to a channel when a webhook request is received" URL.
// The webhook URL is a secret: alfred.yaml names the env var that holds it (webhookEnv).
import { http, secret, type Notifier } from "../../ports.js";
import { reportMarkdown, reportTitle } from "../../report/text.js";

// Slack mrkdwn: *bold* and <url|text> links.
const slackText = (md: string) => md.replace(/\*\*(.+?)\*\*/g, "*$1*").replace(/\[([^\]]+)\]\(([^)]+)\)/g, "<$2|$1>");

export function slack(webhookEnv: string): Notifier {
  return {
    name: "Slack",
    async nightReport(m, _nightDir, reportUrl) {
      const title = reportTitle(m);
      await http("Slack", secret(webhookEnv, "a Slack incoming webhook URL"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: title,
          blocks: [
            { type: "header", text: { type: "plain_text", text: title.slice(0, 150) } },
            { type: "section", text: { type: "mrkdwn", text: slackText(reportMarkdown(m)).slice(0, 2900) } },
            ...(reportUrl ? [{ type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: "Open the report" }, url: reportUrl }] }] : []),
          ],
        }),
      });
    },
    check: async () => (secret(webhookEnv, "a Slack incoming webhook URL"), `webhook in ${webhookEnv}`),
  };
}

export function teams(webhookEnv: string): Notifier {
  return {
    name: "Microsoft Teams",
    async nightReport(m, _nightDir, reportUrl) {
      const body = reportMarkdown(m)
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => ({ type: "TextBlock", text: l, wrap: true, spacing: l.startsWith("- ") ? "None" : "Medium" }));
      await http("Teams", secret(webhookEnv, "a Teams workflow webhook URL"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "message",
          attachments: [{
            contentType: "application/vnd.microsoft.card.adaptive",
            content: {
              $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
              type: "AdaptiveCard",
              version: "1.4",
              body: [{ type: "TextBlock", text: reportTitle(m), weight: "Bolder", size: "Medium", wrap: true }, ...body],
              ...(reportUrl ? { actions: [{ type: "Action.OpenUrl", title: "Open the report", url: reportUrl }] } : {}),
            },
          }],
        }),
      });
    },
    check: async () => (secret(webhookEnv, "a Teams workflow webhook URL"), `webhook in ${webhookEnv}`),
  };
}
