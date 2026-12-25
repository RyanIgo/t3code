#!/usr/bin/env node
// Screenshots a page of the review server (fleet/dev-review.sh) in a browser profile that persists.
// Usage is in USAGE below; --see is a test card's check (desk.mjs `items test`).
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeTimersPromises from "node:timers/promises";

import { landedElsewhere } from "./skills/dev-desk/cardCheck.mjs";

const require = NodeModule.createRequire(new URL("../apps/web/package.json", import.meta.url));
const { chromium } = require("playwright");

const USAGE = `Usage:
  node fleet/dev-look.mjs <path or url> <out.png> [--click "<button or link name>"]... [--wait <text>] [--text <click this text>] [--menu <menu checkbox>] [--tall] [--phone | --tablet]
  node fleet/dev-look.mjs <url> <out.png> --see "<text>"... [--not-home [--home-is-it]] [--panel] [--lands "<address>"] [--phone] [--within <ms>]
--see: every text must be readable on the page the url names (menus, side lists and covered text don't
count, nor a not-found or sign-in page); prints one SEEN {"ok":…,"pictures":[…]} line. On ok the first
picture is <out.png>, and <out>.2.png on show the texts out of view in it, each text outlined.
--panel: text in a side panel counts too (scrolled to, however far down), for a card that tests that
panel itself (the fleet's left column with Home's Me list). A failed check names in "inPanel" the texts
only a side panel or menu shows.
--lands: the address the url ends on, when the app uses up or rewrites the url's values.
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
  for (const char of profile) hash = (hash * 31 + char.charCodeAt(0)) % 5_000;
  const port = 26_000 + hash;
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
const lands = args.includes("--lands") ? args[args.indexOf("--lands") + 1] : null;
const panel = args.includes("--panel");
const SETTLE_MS = 2_000;
// --within: how long to look for the texts (tests shorten it).
const waitMs = args.includes("--within") ? Number(args[args.indexOf("--within") + 1]) : 45_000;

/**
 * What the check asks inside the page. Playwright puts it there as text (so a page's own rules
 * against eval don't stop it): it must stand alone.
 */
function pageTools() {
  const up = (element) => element.parentElement ?? element.getRootNode().host ?? null;
  const within = (element, outer) => {
    for (let at = element; at; at = up(at)) if (at === outer) return true;
    return false;
  };
  const opacity = (element) => {
    let value = 1;
    for (let at = element; at; at = up(at)) value *= Number(getComputedStyle(at).opacity);
    return value;
  };
  /** A menu or side list names screens that aren't open; `data-side-list` marks one no tag gives away. */
  const inSideList = (element) => {
    const row =
      "a, button, li, tr, [role=link], [role=button], [role=row], [role=listitem], [role=option], [role=menuitem], [role=treeitem], [role=tab]";
    let inRow = false;
    for (let at = element; at; at = up(at)) {
      // A tab that isn't the open one only names its screen.
      if (at.matches("[role=tab]:not([aria-selected=true])")) return true;
      // Breadcrumbs name the open screen.
      if (
        at.matches("nav, [role=navigation], [data-side-list]") &&
        !/breadcrumb|file path/i.test(at.ariaLabel ?? "")
      )
        return true;
      // An aside may be the open record's own panel; only its rows and buttons are a list.
      inRow ||= at.matches(row);
      if (inRow && at.matches("aside, [role=complementary]")) return true;
    }
    return false;
  };
  const alpha = (color) => {
    const value = color.startsWith("rgba(")
      ? /,\s*([\d.]+)\)$/.exec(color)
      : /\/\s*([\d.]+)\s*\)$/.exec(color);
    return value ? Number(value[1]) : 1;
  };
  /** Whether something drawn above hides the words, or is a layer over the whole page. */
  const hides = (cover) => {
    const style = getComputedStyle(cover);
    const solid =
      style.backgroundImage !== "none" || /^(img|canvas|video|iframe)$/i.test(cover.tagName)
        ? 1
        : alpha(style.backgroundColor);
    if (solid * opacity(cover) >= 0.2 || (style.backdropFilter ?? "none") !== "none") return true;
    const { width, height } = cover.getBoundingClientRect();
    return (
      style.pointerEvents !== "none" &&
      width * height >= 0.9 * window.innerWidth * window.innerHeight
    );
  };
  // Hit tests skip elements that take no clicks, so for the test everything takes them.
  const touchable = new CSSStyleSheet();
  touchable.replaceSync("*, *::before, *::after { pointer-events: auto !important }");
  const stackAt = (x, y) => {
    const before = [...document.adoptedStyleSheets];
    document.adoptedStyleSheets = [...before, touchable];
    try {
      return document.elementsFromPoint(x, y);
    } finally {
      document.adoptedStyleSheets = before;
    }
  };
  const wordPoints = (element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const boxes = [...range.getClientRects()].filter((box) => box.width > 1 && box.height > 1);
    return (boxes.length > 0 ? boxes : [element.getBoundingClientRect()])
      .slice(0, 20)
      .flatMap((box) =>
        [0.1, 0.5, 0.9].map((part) => [box.left + box.width * part, box.top + box.height / 2]),
      );
  };
  /**
   * The points where the element's words (or, for a frame, the given points in it) can be read now:
   * in view, not see-through and nothing over them.
   */
  const readableAt = (element, inner = null) => {
    if (opacity(element) < 0.1) return [];
    const frame = element.getBoundingClientRect();
    const points = inner
      ? inner.map(([x, y]) => [
          frame.left + element.clientLeft + x,
          frame.top + element.clientTop + y,
        ])
      : wordPoints(element);
    return points.filter(([x, y]) => {
      const stack = stackAt(x, y);
      // In a shadow root, the stack names its host.
      const at = stack.findIndex((hit) => within(hit, element) || within(element, hit));
      if (at < 0) return false;
      // An ancestor alone there means the words are clipped, or behind an open dialog.
      const own = within(stack[at], element) || element.getRootNode() !== document;
      return own && !stack.slice(0, at).some(hides);
    });
  };
  /** The words of the block a match stands in ("<b>Sheet A-101</b> was deleted"). */
  const around = (element) => {
    let at = element;
    while (up(at) && getComputedStyle(at).display.startsWith("inline")) at = up(at);
    return (at.innerText ?? "").slice(0, 300);
  };
  /** The page's title and headings, and its words when there are few of them. */
  const message = () => {
    const visible = (element) =>
      element.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      !inSideList(element);
    const headings = [...document.querySelectorAll("h1, h2, h3, [role=heading]")]
      .filter(visible)
      .map((heading) => heading.innerText);
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let all = "";
    while (walk.nextNode() && all.length <= 300)
      if (
        visible(walk.currentNode.parentElement) &&
        !walk.currentNode.parentElement.closest("header, footer, [role=banner], script, style")
      )
        all += ` ${walk.currentNode.data.trim()}`.trimEnd();
    return { headings: [document.title, ...headings], all: all.length <= 300 ? all : null };
  };
  /** Boxes the words, above everything on the page, so the picture shows what was seen. */
  const outline = (element) => {
    const at = element.getBoundingClientRect();
    const box = document.createElement("div");
    box.dataset.t3Outline = "";
    box.popover = "manual";
    box.style.cssText = `position:fixed;inset:auto;margin:0;padding:0;left:${at.left - 4}px;top:${at.top - 4}px;width:${at.width + 8}px;height:${at.height + 8}px;box-sizing:border-box;border:3px solid rgb(225,29,72);border-radius:6px;background:transparent;pointer-events:none;z-index:2147483647`;
    document.documentElement.append(box);
    box.showPopover?.();
  };
  const clearOutlines = () => {
    for (const box of document.querySelectorAll("[data-t3-outline]")) box.remove();
  };
  return { inSideList, readableAt, around, message, outline, clearOutlines };
}
const PAGE_TOOLS = { content: `window.t3Card = (${pageTools})();` };

/** Whether the match's words can be read now, through every frame around it. */
async function readable(frame, match) {
  let points = await match.evaluate((element) => window.t3Card.readableAt(element));
  for (let at = frame; points.length > 0 && at.parentFrame(); at = at.parentFrame()) {
    const holder = await at.frameElement();
    if (await holder.evaluate((element) => window.t3Card.inSideList(element))) return false;
    points = await holder.evaluate(
      (element, inner) => window.t3Card.readableAt(element, inner),
      points,
    );
  }
  return points.length > 0;
}

/**
 * Where `text` can be read on the page or a frame of it, menus and side lists aside; or null.
 * `scroll` brings each match into view first when it isn't.
 */
async function showsText(page, text, scroll = true) {
  for (const frame of page.frames()) {
    const shown = frame.getByText(text).filter({ visible: true });
    // A frame can go away mid-look (the page reloaded); the next look finds its successor.
    const sides = await shown
      .evaluateAll((elements) => elements.map((element) => window.t3Card.inSideList(element)))
      .catch(() => []);
    const own = sides.flatMap((side, index) => (side && !panel ? [] : [index])).slice(0, 30);
    for (const index of own) {
      const match = shown.nth(index);
      try {
        if (await readable(frame, match)) return match;
        if (!scroll) continue;
        await match.evaluate((element) =>
          element.scrollIntoView({ block: "center", inline: "center", behavior: "instant" }),
        );
        if (frame.parentFrame()) await match.scrollIntoViewIfNeeded({ timeout: 2_000 });
        if (await readable(frame, match)) return match;
      } catch {
        // Gone while it was looked at: the next look finds it again.
      }
    }
  }
  return null;
}

// How a page says its subject isn't there, or that he may not see it.
const MISSING =
  /\bnot found\b|\bcould(?:n['’]t| not) (?:be found|find)\b|\b(?:does(?:n['’]t| not)|no longer) exists?\b|\bsomething went wrong\b|\b(?:application|server) error\b|\baccess denied\b|\bisn['’]t (?:in this chat['’]s list|open in)\b|\bno [\w-]+(?: [\w-]+)? (?:called|named)\b|\b(?:is|are|currently|temporarily) (?:unavailable|not available)\b|\bno longer available\b|\b(?:was|were|has been|have been) (?:deleted|removed)\b|\b(?:do(?:n['’]t| not)|no) (?:have )?(?:permission|access)\b|\bneed (?:access|permission)\b|\brequest access\b|\bnot (?:authori[sz]ed|allowed) to\b|\bsession (?:has |is )?expired\b|\b(?:sign|log) in to (?:continue|view|see)\b|\bplease (?:sign|log) in\b/i;
// A title or heading that is nothing but the error. A code counts only alone ("404 Main St" is a job).
const ERROR_TITLE =
  /^\s*(?:(?:error\s*)?(?:40[0134]|410|50[0234])(?:\s*error)?|(?:40[0134]|410|50[0234])?[\s:–-]*(?:page )?not found|something went wrong|access denied|session expired)[.!]?\s*(?:$|[|·–-])/i;

/** Whether a page with little on it still says it is loading: its name came before its content. */
async function stillLoading(page) {
  for (const frame of page.frames()) {
    const said = await frame.evaluate(() => window.t3Card.message()).catch(() => null);
    if (/\bloading\b/i.test(said?.all ?? "") && !see.some((text) => /\bloading\b/i.test(text)))
      return true;
  }
  return false;
}

/**
 * The words that make this a not-found, error or sign-in page, or null. They must be its main
 * message (an element marked `data-not-found`, a bare error title, or a page with little else on
 * it) or be said of the match itself; a full page may well have a heading such as "Not found (2)".
 */
async function missingPage(page, matches) {
  // A card about the not-found page itself names its words in --see.
  if (see.some((text) => MISSING.test(text) || ERROR_TITLE.test(text))) return null;
  const words = [];
  for (const frame of page.frames()) {
    const marked = frame.locator("[data-not-found]").filter({ visible: true }).first();
    if ((await marked.count().catch(() => 0)) > 0) return (await marked.innerText()).slice(0, 200);
    const said = await frame.evaluate(() => window.t3Card.message()).catch(() => null);
    if (!said) continue;
    words.push(...said.headings.filter((value) => ERROR_TITLE.test(value)));
    if (said.all !== null)
      words.push(...[...said.headings, said.all].filter((v) => MISSING.test(v)));
  }
  for (const match of matches) {
    const said = await match.evaluate((element) => window.t3Card.around(element)).catch(() => "");
    if (MISSING.test(said)) words.push(said);
  }
  return words[0]?.replace(/\s+/g, " ").trim().slice(0, 200) ?? null;
}

/**
 * Pictures that between them show every text, each outlined: the first as the page opens where it
 * can, then one more for each text still out of view. Null when a text went away meanwhile.
 */
async function takePictures(page) {
  const pictures = [];
  let left = see;
  while (left.length > 0) {
    if (!(await showsText(page, left[0], false))) await showsText(page, left[0]);
    await page.waitForTimeout(300);
    const here = new Map();
    for (const text of see) {
      const match = await showsText(page, text, false);
      if (match) here.set(text, match);
    }
    if (!here.has(left[0])) return null;
    for (const match of here.values())
      await match.evaluate((element) => window.t3Card.outline(element));
    pictures.push(await page.screenshot());
    for (const frame of page.frames())
      await frame.evaluate(() => window.t3Card.clearOutlines()).catch(() => {});
    left = left.filter((text) => !here.has(text));
  }
  return pictures;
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

/** The texts that show only in a side panel or menu (in the page, maybe out of view). */
async function onlyInPanel(page, texts) {
  const found = [];
  for (const text of texts)
    for (const frame of page.frames()) {
      const sides = await frame
        .getByText(text)
        .filter({ visible: true })
        .evaluateAll((elements) => elements.map((element) => window.t3Card.inSideList(element)))
        .catch(() => []);
      if (sides.length > 0 && sides.every(Boolean)) {
        found.push(text);
        break;
      }
    }
  return found;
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

/** A test card's check: `{ ok: true, url, pictures }` (where it landed, the files saved), or why not. */
async function checkCard(page) {
  await page.addInitScript(PAGE_TOOLS);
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
    const inPanel = panel ? [] : await onlyInPanel(page, missing);
    return {
      ok: false,
      ...(inPanel.length > 0 ? { inPanel } : {}),
      error: `Not readable on the page itself (menus, side lists and covered text don't count): ${missing.map((text) => `"${text}"`).join(", ")}. ${page.url()} ("${await page.title()}") shows: ${shown.slice(0, 700) || "nothing"}`,
    };
  }
  const until = Date.now() + waitMs;
  while (await stillLoading(page)) {
    if (Date.now() > until)
      return { ok: false, error: `${page.url()} was still loading. Try again.` };
    await page.waitForTimeout(400);
  }
  const shown = (await Promise.all(see.map((text) => showsText(page, text)))).filter(Boolean);
  const gone = await missingPage(page, shown);
  if (gone !== null)
    return {
      ok: false,
      error: `${page.url()} is a not-found, error or sign-in page: "${gone}". If that is what the card tests, add those words as a --see.`,
    };
  // The page opens at its top for the first picture.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const pictures = await takePictures(page);
  if (pictures === null)
    return {
      ok: false,
      error: `${page.url()} kept changing while its picture was taken. Try again.`,
    };
  const landed = page.url();
  const moved = landedElsewhere(url, landed, lands);
  if (moved) return { ok: false, error: moved };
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
  const files = pictures.map((_, index) =>
    index === 0 ? out : `${out.replace(/\.png$/, "")}.${index + 1}.png`,
  );
  for (const [index, file] of files.entries()) NodeFS.writeFileSync(file, pictures[index]);
  return { ok: true, url: landed, pictures: files };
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
