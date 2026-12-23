---
name: alfred-generate-product-map
description: Generate Alfred's product map (.alfred/product-map.yaml) — the features, user flows, routes and business rules every Alfred agent works from — by scanning the repo and exploring the running app. Use after alfred-setup, or when the product changed a lot and the map is stale.
---

# Generate the product map

1. Run `npx alfred map` (add `--no-explore` if the base env is not reachable, `--force` to replace an existing map;
   otherwise a new map is written to `.alfred/product-map.draft.yaml` next to the old one).
   It scans routes, API handler code, data models and the README, crawls the base env as each test account, and an
   AI mapper writes features → flows → routes/components → rules, each with its sources. It takes a few minutes.
2. Review the result with the user — this file steers every test Alfred plans:
   - Every feature and flow should be something a user would recognise; merge or rename ones that are not.
   - Rules matter most (refunds, limits, time windows, permissions, duplicates): check each against the code it cites,
     and add any the user knows that the code does not make obvious.
   - Routes the app does not serve were already dropped; the command prints them.
3. If a draft was written, replace `product-map.yaml` with it once the user agrees.
4. Commit `.alfred/product-map.yaml`, then continue with the alfred-onboard skill.
