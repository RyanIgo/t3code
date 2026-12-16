#!/usr/bin/env node
// Screenshots a page of the review server (fleet/dev-review.sh) in a browser profile that persists.
// Usage is in USAGE below; --see is a test card's check (desk.mjs `items test`).
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeTimersPromises from "node:timers/promises";

const require = NodeModule.createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("playwright");

const USAGE = `Usage:
  node fleet/dev-look.mjs <path or url> <out.png> [--click "<button or link name>"]... [--wait <text>] [--text <click this text>] [--menu <menu checkbox>] [--tall] [--phone | --tablet]
  node fleet/dev-look.mjs <url> <out.png> --see "<text>"... [--not-home [--home-is-it]] [--phone] [--within <ms>]
--see: every text must be visible on the page; prints one SEEN {"ok":…} line, a picture only on ok.
--not-home: none may show on the site's home page, so a wrong page can't pass. --home-is-it: unless
the home page is itself the page tested.`;

const args = process.argv.slice(2);
const [target, out] = args;
if (!target || !out) {
  console.error(USAGE);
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

/**
 * One run at a time on the browser profile: a second one can't open it. The lock is a local port
 * derived from the profile's path, so it ends with the process, however that ends.
 */
async function profileLock(profile) {
  let hash = 0;
  for (const char of profile) hash = (hash * 31 + char.charCodeAt(0)) % 10_000;
  const port = 20_000 + hash;
  for (let waited = 0; waited < 600; waited += 1) {
    const lock = NodeNet.createServer();
    const held = await new Promise((resolve, reject) => {
      lock.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(false) : reject(error)));
      lock.listen({ port, host: "127.0.0.1", exclusive: true }, () => resolve(true));
    });
    if (held) return lock;
    if (waited === 0) console.error("Waiting for another run to finish with the browser…");
    await NodeTimersPromises.setTimeout(500);
  }
  throw new Error("Another run has held the browser for 5 minutes; try again later.");
}

const see = args.flatMap((arg, index) => (arg === "--see" ? [args[index + 1] ?? ""] : []));
const SETTLE_MS = 2_000;
// --within: how long to look for the texts (tests shorten it).
const waitMs = args.includes("--within") ? Number(args[args.indexOf("--within") + 1]) : 45_000;

/** Whether `text` is visible in the page or a frame of it. */
async function showsText(page, text) {
  for (const frame of page.frames()) {
    const shown = frame.getByText(text).filter({ visible: true });
    // A frame can go away mid-look (the page reloaded); the next look finds its successor.
    if ((await shown.count().catch(() => 0)) > 0) return shown.first();
  }
  return null;
}

/** Looks until every text shows; answers the ones that never did. */
async function missingTexts(page, texts, timeoutMs) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const missing = [];
    for (const text of texts) if (!(await showsText(page, text))) missing.push(text);
    if (missing.length === 0 || Date.now() > until) return missing;
    await page.waitForTimeout(400);
  }
}

const pageText = async (page) =>
  (
    await Promise.all(
      page
        .frames()
        .map((frame) => frame.evaluate(() => document.body?.innerText ?? "").catch(() => "")),
    )
  )
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

/** The texts the page shows at any time until its words stop changing (30 s at most). */
async function textsWhileLoading(page, texts) {
  const until = Date.now() + 30_000;
  const found = new Set();
  let last = "";
  let since = Date.now();
  for (;;) {
    for (const text of texts) if (await showsText(page, text)) found.add(text);
    const now = await pageText(page);
    if (now !== last) [last, since] = [now, Date.now()];
    const settled = last !== "" && Date.now() - since > SETTLE_MS * 2;
    if (found.size > 0 || settled || Date.now() > until) return { found: [...found], text: last };
    await page.waitForTimeout(400);
  }
}

const address = (raw) => {
  const { origin, pathname, search, hash } = new URL(raw);
  return `${origin}${pathname.replace(/\/+$/, "")}${search}${hash.replace(/^#\/?$/, "")}`;
};

/** A test card's check: `{ ok: true }` with the picture saved, or why not. */
async function checkCard(page) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90_000 });
  if (response && response.status() >= 400)
    return { ok: false, error: `${url} answered ${response.status()}.` };
  // In touch emulation the dev server reloads the page once while it starts; let that settle.
  if (phone) await page.waitForTimeout(12_000);
  let missing = await missingTexts(page, see, waitMs);
  // Seen once isn't enough: a page that then moves on (a redirect, a sign-in) isn't the screen.
  if (missing.length === 0) {
    await page.waitForTimeout(SETTLE_MS);
    missing = await missingTexts(page, see, 5_000);
  }
  if (missing.length > 0) {
    const shown = await pageText(page);
    return {
      ok: false,
      error: `Not on the page: ${missing.map((text) => `"${text}"`).join(", ")}. ${page.url()} ("${await page.title()}") shows: ${shown.slice(0, 700) || "nothing"}`,
    };
  }
  const first = await showsText(page, see[0]);
  await first?.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(300);
  const picture = await page.screenshot();
  const landed = page.url();
  if (args.includes("--not-home")) {
    const home = await page.goto(new URL("/", url).toString(), {
      waitUntil: "domcontentloaded",
      timeout: 90_000,
    });
    // A site with no page at its root has no home page to be mistaken for.
    if (!home || home.status() < 400) {
      const { found, text } = await textsWhileLoading(page, see);
      const same = address(page.url()) === address(landed);
      if (text === "" && found.length === 0)
        return {
          ok: false,
          error: `The home page (${page.url()}) stayed blank, so the text couldn't be compared with it. Try again.`,
        };
      if (found.length > 0 && !(same && args.includes("--home-is-it")))
        return {
          ok: false,
          error: `${found.map((value) => `"${value}"`).join(", ")} also shows on the home page (${page.url()}), so it doesn't prove the right screen opened. Use text only the changed screen shows.`,
        };
    }
  }
  NodeFS.writeFileSync(out, picture);
  return { ok: true, url: landed };
}

const lock = await profileLock(NodePath.join(state, "browser"));
const context = await chromium.launchPersistentContext(NodePath.join(state, "browser"), {
  headless: true,
  viewport: { width: size.width, height: args.includes("--tall") ? 2600 : size.height },
  ...(phone || tablet ? { isMobile: true, hasTouch: true } : {}),
});
try {
  const page = context.pages()[0] ?? (await context.newPage());
  if (see.length > 0) {
    const answer = await checkCard(page).catch((error) => ({
      ok: false,
      error: `Couldn't open ${url}: ${error.message.split("\n")[0]}`,
    }));
    console.log(`SEEN ${JSON.stringify(answer)}`);
    process.exitCode = answer.ok ? 0 : 1;
  } else await look(page);
} finally {
  await context.close();
  lock.close();
}

async function look(page) {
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
}
