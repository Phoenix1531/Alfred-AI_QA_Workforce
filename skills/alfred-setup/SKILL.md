---
name: alfred-setup
description: Set up Alfred, the AI QA workforce, in the current repository — writes .alfred/alfred.yaml for the team's tracker (Jira, Azure Boards, GitHub Issues, Linear), code host (GitHub, Azure Repos) and test environments, then checks every connection. Use when someone wants Alfred to start testing their tickets or PRs.
---

# Set up Alfred in this repo

Alfred is not on npm: check `alfred --help` works first. If not, install it from GitHub as the README's Install
section shows (never run `npx alfred`, which would fetch an unrelated npm package).

1. Run `alfred init` at the repo root. It detects the code host and base branch from git and asks for the tracker
   and the test environments (fixed staging/QA URLs, local builds, or Vercel/Netlify/Cloudflare PR previews).
   In CI or without a terminal, pass flags: `--tracker jira --project KEY --provider static --base URL --head URL --yes`.
2. Ask the user to copy `.alfred/.env.example` to `.alfred/.env` and fill in the tokens. Never type or ask for tokens
   yourself; they stay in that gitignored file.
3. Review `.alfred/alfred.yaml` with the user:
   - `auth`: the login page path, the email/password field selectors, the submit button's text and the page after login.
     Open the app's login page to read them; remove `auth` and `accounts` if the app has no login.
   - `accounts`: one test user per role (never a real customer account; passwords via `passwordEnv`).
   - `tracker.states`: the exact names of the "ready for QA", "passed" and "failed" states in their tracker.
   - `envs`: Alfred refuses hosts that are not named as test environments (staging, qa, preview) unless listed in
     `envs.allowHosts`. Never point it at production.
4. Run `alfred doctor` and fix every ✗ line until it prints "All good".
5. Continue with the alfred-generate-product-map skill.
