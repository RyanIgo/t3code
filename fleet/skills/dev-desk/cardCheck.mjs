// Test cards checked before they reach Rigo (desk.mjs `items test` and `items recheck`): the card's
// wording rules, and opening its link in a browser (the t3code checkout's fleet/dev-look.mjs) to
// see the expected text and take the picture. The hub keeps its own rules (fleet/hub/cardRules.mjs).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

/** Text shorter than this is on almost any page. */
export const MIN_SEE = 4;
/** What the hub keeps of a text (cardRules.mjs). */
const MAX_SEE_TEXT = 300;
const LINK = /https?:\/\/|\bwww\.|\blocalhost:\d|\b[\w-]+\.ts\.net\b/i;
const OWN_SIGN_IN = "the preview keeps its own sign-in";
const STEP = /^\s*(\d{1,2})[.)]\s+/;

/** Every value given for a repeatable option (`--see a --see b`). */
export function optionValues(args, name) {
  const values = [];
  for (let index = 0; index < args.length; index += 1) {
    if (!args[index].startsWith("--")) continue;
    if (args[index] === name) values.push(String(args[index + 1] ?? "").trim());
    index += 1;
  }
  return values;
}

const plain = (text) => String(text).replace(/\s+/g, " ").trim().toLowerCase();

/** The title and first step of a card (past a sign-in step): where it names its example. */
function opening(text) {
  const lines = text.split("\n").filter((entry) => entry.trim() && !entry.includes(OWN_SIGN_IN));
  return lines.slice(0, 2).join(" ");
}

/**
 * What is wrong with a card before anything is opened, or null. `previews` is every --preview
 * given, `see` every --see; `kept` that a replacement leaves the old card's words as they were.
 */
export function cardProblem({ text, pass, previews, see, unchecked, screen, kept = false }) {
  if (!String(text ?? "").trim()) return "A test card needs what to check.";
  if (previews.length > 1)
    return "One card, one screen: give one --preview, and split a check that spans screens into a card each.";
  if (kept && (LINK.test(text) || LINK.test(pass ?? "")))
    return 'The old card\'s own text has links in it, so it can\'t be kept as it is. Rewrite it without them: items test <#n> "<new text>" --pass "<new passing>" --replace <card id>.';
  if (LINK.test(text) || LINK.test(pass ?? ""))
    return "No links in the steps: the card's button opens --preview. Split a check that needs another page into its own card.";
  if (see.length > 0 && unchecked !== undefined)
    return "Use --see (checked) or --unchecked (can't be opened), not both.";
  if (unchecked !== undefined && !unchecked.trim())
    return '--unchecked needs the reason, e.g. "needs the Excel add-in".';
  if (screen !== undefined && !screen.trim())
    return "--screen needs why this page is the thing tested.";
  if (unchecked !== undefined) return null;
  if (see.length === 0)
    return 'Say what Rigo should see there: --see "<text on the changed screen>" (the tool opens the link, looks for it and takes the picture). Can\'t be opened from here? --unchecked "<why>".';
  const short = see.find((value) => value.length < MIN_SEE);
  if (short !== undefined)
    return `--see "${short}" is too short to prove the page: use at least ${MIN_SEE} characters from the changed screen.`;
  if (see.some((value) => value.length > MAX_SEE_TEXT))
    return `A --see text is at most ${MAX_SEE_TEXT} characters: use a short one from the changed screen.`;
  if (!see.some((value) => plain(opening(text)).includes(plain(value))))
    return `The card's title or step 1 names the example to look at, in the words on the page: use one of the --see texts there (${see.map((value) => `"${value}"`).join(", ")}), or add a --see for the example it names.`;
  return null;
}

/** The card's text with the sign-in as its first step, the others numbered on after it. */
export function withSignIn(text, where) {
  if (text.includes(OWN_SIGN_IN)) return text;
  const [title, ...rest] = text.split("\n");
  const steps = rest.map((entry) =>
    entry.replace(STEP, (match, number) => match.replace(number, String(Number(number) + 1))),
  );
  const press = where === "phone" ? "tap" : "click";
  return [
    title,
    `1. If it asks, ${press} Sign in and sign in as you usually do (${OWN_SIGN_IN})`,
    ...steps,
  ].join("\n");
}

/** The test cards on an item still waiting for Rigo's result. */
export function openCards(item) {
  if (item.status === "done" || item.stashed) return [];
  const tested = new Set(
    item.comments.filter((entry) => entry.kind === "result").map((entry) => entry.testId),
  );
  return item.comments.filter(
    (entry) => entry.kind === "test" && !entry.withdrawnAt && !tested.has(entry.id),
  );
}

/** Every value `asked` gives is still in `got`; values the page added are fine. */
const keepsValues = (asked, got) =>
  [...new Set(asked.keys())].every((key) => {
    const left = got.getAll(key);
    return asked.getAll(key).every((value) => left.includes(value));
  });

/** A link's #/route as its path and values; a plain #anchor counts as a route too. */
function hashRoute(url) {
  const [path, query = ""] = url.hash.replace(/^#/, "").split("?");
  return { path: path.replace(/^\/|\/+$/g, ""), values: new URLSearchParams(query) };
}

const trimmed = (url) => url.pathname.replace(/\/+$/, "");

/** The Work Item a fleet app address opens: its number, chat and machine where the address has them. */
function fleetItem(url) {
  const parts = trimmed(url).split("/").slice(1).map(decodeURIComponent);
  const values = url.searchParams;
  if (trimmed(url) === "/hub/items")
    return { item: values.get("item"), thread: values.get("thread"), env: values.get("env") };
  if (parts.length === 4 && parts[0] === "repos" && parts[2] === "items")
    return { item: parts[3], thread: values.get("chat"), env: null };
  if (parts.length === 2 && !["hub", "repos", "a", "fleet"].includes(parts[0]))
    return { item: values.get("item"), thread: parts[1], env: parts[0] };
  return null;
}

/** The fleet app's own moves: the same Work Item at another of its addresses (fleetLinks.ts). */
function sameFleetItem(from, to) {
  const [asked, got] = [fleetItem(from), fleetItem(to)];
  if (!asked?.item || !got || asked.item !== got.item || !got.thread) return false;
  // A repo's item address may leave the chat out; any other names it, and it must be the same.
  const repoLink = from.pathname.startsWith("/repos/");
  if (asked.thread ? asked.thread !== got.thread : !repoLink) return false;
  return !asked.env || !got.env || asked.env === got.env;
}

/**
 * Why the address a link ended on isn't the screen it names, or null when it is: another host,
 * path or #/route, or a value of the link changed or gone. Values the page added are fine.
 * `lands` is where the card says its link ends, for an app that uses up or rewrites its values.
 */
export function landedElsewhere(link, landed, lands = null) {
  if (!landed) return `${link} didn't say which address it ended on.`;
  const [from, to] = [new URL(lands ?? link, link), new URL(landed)];
  const [asked, got] = [hashRoute(from), hashRoute(to)];
  // An anchor the page adds to a link without one is the same screen; a #/route isn't.
  const sameRoute = asked.path === got.path || (!asked.path && !to.hash.startsWith("#/"));
  const samePlace =
    trimmed(from) === trimmed(to) && keepsValues(from.searchParams, to.searchParams);
  if (
    from.host === to.host &&
    sameRoute &&
    keepsValues(asked.values, got.values) &&
    (samePlace || sameFleetItem(from, to))
  )
    return null;
  const moved = `The link moved on to another address: ${landed} (asked for ${link}${lands ? `, to land on ${lands}` : ""}).`;
  // Only its values differ: linking where it ended would open the page without them.
  if (from.host === to.host && trimmed(from) === trimmed(to) && asked.path === got.path)
    return `${moved} If the app uses up or rewrites the link's values and this is still the screen to test, keep the link and add --lands "${landed}"; otherwise fix the link or the preview's data.`;
  return `${moved} If that is the screen to test, link it directly (or, when only this link opens it, add --lands "<that address>" on the same host); otherwise fix the link or the preview's data.`;
}

/** Where `--lands` says the link ends, in full, or `{ error }`: an address on the link's own host. */
export function landsAddress(lands, preview) {
  let to;
  try {
    to = new URL(lands, preview);
  } catch {
    to = null;
  }
  if (!String(lands).trim() || !to || !/^https?:$/.test(to.protocol))
    return { error: '--lands is the address the link ends on (--lands "<address>").' };
  if (to.host !== new URL(preview).host)
    return {
      error: `--lands stays on the link's own host (${new URL(preview).host}), not ${to.host}.`,
    };
  return { url: to.href };
}

/** The t3code checkout's browser script: beside this file in the repo, else ~/t3code. */
function lookScript() {
  const here = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
  const places = [
    process.env.T3_FLEET_REPO,
    NodePath.resolve(here, "..", "..", ".."),
    NodePath.join(NodeOS.homedir(), "t3code"),
  ].filter(Boolean);
  for (const place of places) {
    const script = NodePath.join(place, "fleet", "dev-look.mjs");
    if (NodeFS.existsSync(script)) return script;
  }
  return null;
}

/** The browser script's answer about `url`; one that can't be read is a failed check. */
function readAnswer(raw, url, lands) {
  let answer = null;
  try {
    answer = JSON.parse(raw);
  } catch {
    // Told below, like any answer without a yes or no.
  }
  if (typeof answer?.ok !== "boolean")
    return { ok: false, error: `The browser check's answer can't be read: ${raw.slice(0, 200)}` };
  if (!answer.ok)
    return {
      ok: false,
      error: String(answer.error ?? "it didn't say why"),
      inPanel: Array.isArray(answer.inPanel) ? answer.inPanel.map(String) : [],
    };
  // Looked at here too: an older checkout's script passes a link that moved on.
  let moved;
  try {
    moved = landedElsewhere(url, answer.url, lands);
  } catch {
    moved = `The browser check ended on an address that can't be read: ${String(answer.url)}`;
  }
  return moved ? { ok: false, error: moved } : answer;
}

/**
 * Opens `url` and looks for every `see` text: `{ ok: true, pictures }` (files, the first is `out`),
 * or `{ ok: false, error }` saying what the page showed or where else the link led. `lands` is where
 * the link may end; `compareHome` also refuses text the site's home page shows; `screen` lets the
 * home page itself be the thing tested; `panel` counts text in a side panel (the card tests it).
 */
/** What to add to a failed check whose texts only a side panel shows: how to test that panel. */
export function panelHint(inPanel = []) {
  if (inPanel.length === 0) return "";
  const texts = inPanel.map((text) => `"${text}"`).join(", ");
  return ` ${texts} only shows in a side panel or menu (on the fleet, the left column with Home's Me list). If that panel is what the card tests, add --screen "<why: the panel itself is tested>" and it is checked there, scrolled to however far down.`;
}

export function openAndSee({
  url,
  see,
  phone,
  out,
  lands = null,
  compareHome = true,
  screen = false,
  panel = false,
}) {
  const script = lookScript();
  if (!script)
    return {
      ok: false,
      error:
        "No t3code checkout here to open the page with (~/t3code, or set T3_FLEET_REPO). Run it on a machine with one.",
    };
  const run = NodeChildProcess.spawnSync(
    process.execPath,
    [
      script,
      url,
      out,
      ...see.flatMap((text) => ["--see", text]),
      ...(lands ? ["--lands", lands] : []),
      ...(phone ? ["--phone"] : []),
      ...(compareHome ? ["--not-home"] : []),
      ...(screen ? ["--home-is-it"] : []),
      ...(panel ? ["--panel"] : []),
    ],
    { encoding: "utf8", timeout: 10 * 60_000, maxBuffer: 8 * 1024 * 1024 },
  );
  const answer = /^SEEN (.+)$/m.exec(run.stdout ?? "")?.[1];
  if (answer) return { pictures: [out], ...readAnswer(answer, url, lands) };
  return {
    ok: false,
    error: `The browser check didn't run: ${(run.stderr || run.error?.message || "no answer (an older fleet/dev-look.mjs? pull the t3code checkout)").trim().slice(0, 600)}`,
  };
}
