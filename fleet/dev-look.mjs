#!/usr/bin/env node
// Screenshot a page of the live review server (fleet/dev-review.sh) in a browser profile that
// persists between runs, so dismissed notices and machine pairings stay put.
//
//   node fleet/dev-look.mjs <path or url> <out.png> [--click "<button or link name>"]... [--wait <text>] [--text <click this text>] [--menu <menu checkbox>] [--tall] [--phone | --tablet]
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";

const require = NodeModule.createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("playwright");

const args = process.argv.slice(2);
const [target, out] = args;
if (!target || !out) {
  console.error(
    'Usage: node fleet/dev-look.mjs <path or url> <out.png> [--click "<name>"]... [--wait <text>]',
  );
  process.exit(1);
}
const state = NodePath.join(
  process.env.XDG_CACHE_HOME ?? NodePath.join(NodeOS.homedir(), ".cache"),
  "t3-fleet-dev",
);
const base = NodeFS.existsSync(NodePath.join(state, "url"))
  ? NodeFS.readFileSync(NodePath.join(state, "url"), "utf8").trim()
  : "http://localhost:5740";
const url = /^https?:/.test(target) ? target : new URL(target, base).toString();

// --phone is an iPhone 15 (390×844), --tablet an iPad in portrait (820×1180), both touch.
const phone = args.includes("--phone");
const tablet = args.includes("--tablet");
const size = phone
  ? { width: 390, height: 844 }
  : tablet
    ? { width: 820, height: 1180 }
    : { width: 1440, height: 900 };
const context = await chromium.launchPersistentContext(NodePath.join(state, "browser"), {
  headless: true,
  viewport: { width: size.width, height: args.includes("--tall") ? 2600 : size.height },
  ...(phone || tablet ? { isMobile: true, hasTouch: true } : {}),
});
try {
  const page = context.pages()[0] ?? (await context.newPage());
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let failure = null;
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90_000 });
    // In touch emulation the dev server reloads the page once while it starts; let that settle.
    if (phone || tablet) await page.waitForTimeout(12_000);
    const steps = args
      .slice(2)
      .filter((arg) => !["--tall", "--phone", "--tablet", "--review"].includes(arg));
    for (let i = 0; i < steps.length; i += 2) {
      const [flag, value] = [steps[i], steps[i + 1]];
      if (flag === "--wait") await page.getByText(value).first().waitFor({ timeout: 60_000 });
      if (flag === "--menu") {
        await page
          .getByRole("menuitemcheckbox", { name: value, exact: true })
          .click({ timeout: 30_000 });
        await page.waitForTimeout(500);
      }
      if (flag === "--text") {
        await page.getByText(value).first().click({ timeout: 30_000 });
        await page.waitForTimeout(500);
      }
      if (flag === "--click") {
        const named = page
          .getByRole("button", { name: value, exact: true })
          .or(page.getByRole("link", { name: value, exact: true }));
        await named.first().click({ timeout: 30_000 });
        await page.waitForTimeout(500);
      }
    }
    // --review: show where the steps landed as a Review tab (its mode lives in the window name).
    if (args.includes("--review")) {
      await page.evaluate(() => {
        window.name = "t3-review";
        window.location.reload();
      });
      await page.waitForLoadState("domcontentloaded");
      await page.getByText("Normal window").first().waitFor({ timeout: 120_000 });
    }
  } catch (error) {
    failure = error.message.split("\n")[0];
  }
  await page.waitForTimeout(phone || tablet ? 1500 : 800);
  await page.screenshot({ path: out });
  console.log(
    `Saved ${out} (${page.url()})${errors.length ? `\nPage errors:\n${errors.join("\n")}` : ""}`,
  );
  if (failure) {
    console.error(`Failed: ${failure}`);
    process.exitCode = 1;
  }
} finally {
  await context.close();
}
