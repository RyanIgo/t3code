// Drives the Page editor in a headless browser: types, moves lines, checks items, and prints
// what the hub saved. Usage: node fleet/dev-page-test.mjs <thread id> <out.png>
import * as NodeModule from "node:module";

const require = NodeModule.createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("playwright");
const [thread = "page-test", out = "page.png"] = process.argv.slice(2);
const base = process.env.DEV_BASE ?? "http://localhost:5740";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(`${base}/fleet/workpage?thread=${encodeURIComponent(thread)}`);
await page.getByText("Working on").first().waitFor({ timeout: 60_000 });

const rows = () =>
  page
    .locator(".row .body, .row textarea")
    .evaluateAll((els) => els.map((e) => e.value ?? e.textContent));

await page.getByText("Squirrels").first().click();
await page.keyboard.press("Escape");
// Add a task under Working on: click its heading row, End, Enter, type.
await page.locator(".row", { hasText: "Working on" }).first().click();
await page.keyboard.press("End");
await page.keyboard.press("Enter");
await page.keyboard.type("- [ ] ship the Page editor @rigo");
await page.keyboard.press("Enter");
await page.keyboard.type("write **docs** for `chatpage`");
await page.keyboard.press("Control+Enter");
await page.keyboard.press("Enter");
await page.keyboard.type("second task !high");
await page.keyboard.press("Alt+ArrowUp");
await page.keyboard.press("Alt+ArrowUp");
await page.keyboard.press("Alt+ArrowUp");
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
console.log("after edits:", JSON.stringify((await rows()).slice(0, 9)));
await page.keyboard.press("Control+z");
console.log("after undo:", JSON.stringify((await rows()).slice(0, 9)));
await page.keyboard.press("Escape");
await page.waitForTimeout(1200);
console.log("status:", await page.locator("#status").textContent());
const saved = await page.evaluate(
  async (id) => (await (await fetch(`/fleet/workpages/${encodeURIComponent(id)}`)).json()).text,
  thread,
);
console.log("saved on hub:\n" + saved);
console.log(errors.length ? `page errors: ${errors.join(" | ")}` : "no page errors");
await browser.close();
