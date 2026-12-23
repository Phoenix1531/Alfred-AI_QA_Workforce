// The core steps against a tiny local app (login form, a counter, a list), in a real browser.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { loadActions } from "../src/qa/actions.ts";
import { runScenario } from "../src/qa/runner.ts";

const PAGES: Record<string, string> = {
  "/login": `<form onsubmit="event.preventDefault(); location.href='/home'"><label>Email <input type="email"></label><label>Password <input type="password"></label><button>Sign in</button></form>`,
  "/home": `<h1>Your basket</h1><p id="count">Items: 2</p><ul><li class="item">Tea</li><li class="item">Milk</li></ul>
    <label>Coupon <input name="coupon"></label><button onclick="document.getElementById('count').textContent='Items: 3'">Add scones</button>`,
};

let server: ReturnType<typeof createServer>;
let baseUrl = "";
before(async () => {
  server = createServer((req, res) => {
    const page = PAGES[req.url ?? ""];
    res.writeHead(page ? 200 : 404, { "content-type": "text/html" }).end(page ? `<!doctype html><title>Shop</title>${page}` : "nope");
  });
  await new Promise<void>((r) => server.listen(0, r));
  baseUrl = `http://localhost:${(server.address() as any).port}`;
});
after(() => server.close());

const project = async () => ({
  name: "Shop", dir: ".", repo: ".", baseUrl, config: {} as any,
  auth: { loginPath: "/login", email: 'input[type="email"]', password: 'input[type="password"]', submit: "Sign in", success: "/home" },
  accounts: { user: { email: "qa@shop.test", password: "secret" } },
  actions: await loadActions(),
});
const out = mkdtempSync(join(tmpdir(), "alfred-steps-"));

test("a scenario of core steps passes on a working page", async () => {
  const r = await runScenario(await project(), {
    id: "REG-BASKET", title: "Adding scones adds one item", collection: "regression", feature: "basket",
    steps: [
      { action: "login", as: "user" },
      { action: "expectUrl", path: "/home" },
      { action: "expectText", text: "Your basket" },
      { action: "expectCount", selector: "li.item", equals: 2 },
      { action: "fill", label: "Coupon", value: "TEA10" },
      { action: "expectValue", label: "Coupon", equals: "TEA10" },
      { action: "readText", selector: "#count", match: "(\\d+)", number: true, save: "before" },
      { action: "click", role: "button", name: "Add scones" },
      { action: "readText", selector: "#count", match: "(\\d+)", number: true, save: "after" },
      { action: "expectVar", name: "after", equals: "before", plus: 1 },
    ],
  }, out);
  assert.equal(r.status, "PASS", JSON.stringify(r.failure));
});

test("a broken expectation is a FAIL with expected and actual, not an error", async () => {
  const r = await runScenario(await project(), {
    id: "REG-COUNT", title: "Three items", collection: "regression", feature: "basket",
    steps: [{ action: "goto", path: "/home" }, { action: "expectCount", selector: "li.item", equals: 3 }],
  }, out);
  assert.equal(r.status, "FAIL");
  assert.deepEqual([r.failure?.step, r.failure?.expected, r.failure?.actual], [2, 3, 2]);
});

test("an unknown step is refused before anything runs", async () => {
  await assert.rejects(
    runScenario(await project(), { id: "X", title: "", collection: "sanity", feature: "", steps: [{ action: "teleport" }] }, out),
    /unknown steps teleport/,
  );
});
