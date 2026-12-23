---
name: alfred-onboard
description: Write and validate Alfred's first automated test scenarios from the product map, then schedule nightly QA. Use after the product map exists, or to grow coverage for new features.
---

# Onboard: the first test suite

1. Run `npx alfred onboard` (`--max N` scenarios, default 12; `--writer agent` to skip Tirion even if installed).
   Tirion (or Alfred's Scenario Writer agent) writes sanity and regression scenarios from the product map using only
   Alfred's steps; Alfred runs each on the base env and keeps only the ones that pass.
2. Read the output with the user:
   - "Not kept" lists scenarios that failed on the current product with the reason — usually a wrong label or text.
   - "Not covered yet" lists flows that need a product-specific step. Add those to `.alfred/actions.ts`
     (export `actions` and `describe`; each step gets `ctx.page`, `ctx.open(path)`, `ctx.vars` and
     `throw ctx.fail(message, expected, actual)` for a broken expectation), then run `alfred onboard` again.
3. Run `npx alfred qa` to see the whole suite pass on the base env, and `npx alfred doctor` once more.
4. Commit `.alfred/` (scenarios, product map, actions.ts; runs/ and .env are gitignored).
5. Schedule it: `npx alfred schedule install` runs a night at `schedule.at` every day, or test one ticket now with
   `npx alfred test <TICKET-KEY>` (this comments on the ticket, files bugs and moves it).
