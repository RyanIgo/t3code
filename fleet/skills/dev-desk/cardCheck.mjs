// Test cards checked before they reach Rigo (desk.mjs `items test` and `items recheck`): the card's
// wording rules, and opening its link in a browser (the t3code checkout's fleet/dev-look.mjs) to
// see the expected text and take the picture. The hub keeps its own rules (fleet/hub/cardRules.mjs).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** Text shorter than this is on almost any page. */
export const MIN_SEE = 4;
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
 * given, `see` every --see.
 */
export function cardProblem({ text, pass, previews, see, unchecked, screen }) {
  if (!String(text ?? "").trim()) return "A test card needs what to check.";
  if (previews.length > 1)
    return "One card, one screen: give one --preview, and split a check that spans screens into a card each.";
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

/** The t3code checkout's browser script: beside this file in the repo, else ~/t3code. */
function lookScript() {
  const here = NodePath.dirname(new URL(import.meta.url).pathname);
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

/**
 * Opens `url` and looks for every `see` text: `{ ok: true }` with the picture written to `out`, or
 * `{ ok: false, error }` saying what the page showed. `compareHome` also refuses text the site's
 * home page shows; `screen` lets the home page itself be the thing tested.
 */
export function openAndSee({ url, see, phone, out, compareHome = true, screen = false }) {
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
      ...(phone ? ["--phone"] : []),
      ...(compareHome ? ["--not-home"] : []),
      ...(screen ? ["--home-is-it"] : []),
    ],
    { encoding: "utf8", timeout: 10 * 60_000, maxBuffer: 8 * 1024 * 1024 },
  );
  const answer = /^SEEN (.+)$/m.exec(run.stdout ?? "")?.[1];
  if (answer) return JSON.parse(answer);
  return {
    ok: false,
    error: `The browser check didn't run: ${(run.stderr || run.error?.message || "no answer (an older fleet/dev-look.mjs? pull the t3code checkout)").trim().slice(0, 600)}`,
  };
}
