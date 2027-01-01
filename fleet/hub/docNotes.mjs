// @ts-check
// Comments and suggested edits on a living doc. A comment or suggestion is anchored to
// words in one tab: their character range in the tab's text (its HTML without tags, as the
// browser's textContent reads it) plus the words themselves, so it is found again after the
// text around it changes. An agent never changes Rigo's text: it suggests, and he accepts or
// turns it down. A whole tab an agent writes over his text becomes one suggestion too
// (channel "tab", its replacement the new HTML). Pure.

export const MAX_COMMENT = 4000;
export const MAX_QUOTE = 1000;
const MAX_NOTE = 300;
const MAX_AUTHOR = 80;

/** @typedef {{ tag: true, raw: string } | { tag: false, raw: string, text: string }} Token */

const ENTITIES = /** @type {Record<string, string>} */ ({
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
});

/** @param {string} raw */
function decode(raw) {
  return raw.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] === "#") {
      const code =
        name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1));
      return Number.isFinite(code) && code > 0 && code < 0x110000
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** @param {string} text */
export const escapeText = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** HTML split into tags (comments included) and text runs. @param {string} html @returns {Token[]} */
export function tokens(html) {
  const out = /** @type {Token[]} */ ([]);
  const re = /<!--[\s\S]*?-->|<[^>]*>/g;
  let at = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m.index > at) {
      const raw = html.slice(at, m.index);
      out.push({ tag: false, raw, text: decode(raw) });
    }
    out.push({ tag: true, raw: m[0] });
    at = m.index + m[0].length;
  }
  if (at < html.length) {
    const raw = html.slice(at);
    out.push({ tag: false, raw, text: decode(raw) });
  }
  return out;
}

/** A tab's text, as the page reads it (textContent). @param {string} html */
export const htmlText = (html) =>
  tokens(html ?? "")
    .map((token) => (token.tag ? "" : token.text))
    .join("");

/**
 * Where `quote` is in `text`: the occurrence nearest `hint` (the range it was made on), or -1.
 * @param {string} text @param {string} quote @param {number | null} [hint]
 */
export function locate(text, quote, hint = null) {
  if (!quote) return -1;
  let best = -1;
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
    if (hint === null) return at;
    if (best === -1 || Math.abs(at - hint) < Math.abs(best - hint)) best = at;
  }
  return best;
}

/**
 * The tab's HTML with the text from `start` to `end` replaced by `replacement` (plain text). The
 * tags around it stay; a range across several text runs leaves the new words in the first.
 * @param {string} html @param {number} start @param {number} end @param {string} replacement
 */
export function replaceText(html, start, end, replacement) {
  let at = 0;
  let placed = false;
  return tokens(html)
    .map((token) => {
      if (token.tag) return token.raw;
      const from = at;
      const to = at + token.text.length;
      at = to;
      if (to < start || from > end || (to === start && start !== end) || (from === end && placed))
        return token.raw;
      const head = token.text.slice(0, Math.max(0, start - from));
      const tail = token.text.slice(Math.max(0, Math.min(token.text.length, end - from)));
      const middle = placed ? "" : replacement;
      placed = true;
      return escapeText(head + middle + tail);
    })
    .join("");
}

const text = (/** @type {unknown} */ value, /** @type {number} */ max) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

/** @param {unknown} value */
const offset = (value) => (Number.isInteger(value) && Number(value) >= 0 ? Number(value) : null);

/**
 * The words a new comment or suggestion sits on, checked against the tab as it is now: `{ start,
 * end, quote }` or `{ error }`. Without a range, the words are looked for in the tab.
 * @param {string} tabText @param {{ quote?: unknown, start?: unknown }} input
 */
export function anchorOn(tabText, { quote, start }) {
  const words = typeof quote === "string" ? quote.slice(0, MAX_QUOTE) : "";
  if (!words.trim()) return { error: "say which words it is about (quote)" };
  const hint = offset(start);
  if (hint !== null && tabText.slice(hint, hint + words.length) === words)
    return { start: hint, end: hint + words.length, quote: words };
  const at = locate(tabText, words, hint);
  if (at === -1)
    return { error: `"${words.slice(0, 80)}" isn't in that tab now. Read the doc again.` };
  if (hint === null && tabText.indexOf(words, at + 1) !== -1)
    return {
      error: `"${words.slice(0, 80)}" appears more than once in that tab; quote a few more words.`,
    };
  return { start: at, end: at + words.length, quote: words };
}

/**
 * A new comment, or `{ error }`. A reply names its thread (`parent`) and has no anchor.
 * @param {{ body?: unknown, parent?: unknown, author?: unknown }} input
 */
export function cleanComment(input) {
  const body = text(input.body, MAX_COMMENT);
  if (!body) return { error: "a comment needs text" };
  const parent =
    typeof input.parent === "string" && /^[a-f0-9]{12}$/.test(input.parent) ? input.parent : null;
  return { body, parent, author: text(input.author, MAX_AUTHOR) || null };
}

/** @param {{ note?: unknown, author?: unknown }} input */
export const suggestionMeta = (input) => ({
  note: text(input.note, MAX_NOTE) || null,
  author: text(input.author, MAX_AUTHOR) || null,
});

/**
 * What accepting a suggestion makes of the tab now: `{ html }`, or `{ error }` when the words it
 * changes aren't there any more.
 * @param {string} tabHtml
 * @param {{ channel: string, quote: string, replacement: string, anchor_start: number }} suggestion
 */
export function acceptedHtml(tabHtml, suggestion) {
  if (suggestion.channel === "tab") return { html: suggestion.replacement };
  const now = htmlText(tabHtml);
  const at = locate(now, suggestion.quote, suggestion.anchor_start);
  if (at === -1)
    return {
      error:
        "The words this suggestion changes were edited since. Turn it down, or ask for it again on the new words.",
    };
  return { html: replaceText(tabHtml, at, at + suggestion.quote.length, suggestion.replacement) };
}

/** Who someone is on the page: an agent's own name, or a sign-in's first part ("Rigo"). */
export function displayName(
  /** @type {string | null | undefined} */ author,
  /** @type {string | null | undefined} */ by,
) {
  if (author) return author;
  const local = String(by ?? "").split("@")[0];
  return local ? local[0].toUpperCase() + local.slice(1) : "Someone";
}

const clip = (/** @type {string} */ value, /** @type {number} */ max) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
const oneLine = (/** @type {string} */ value) => value.replace(/\s+/g, " ").trim();

/**
 * The message the doc's chat gets for a person's comment or reply (`thread`: a reply's first comment).
 * @param {{ id: string, title: string }} doc @param {string} tabTitle @param {any} comment
 * @param {{ quote: string | null } | null} thread
 * @param {{ diagram?: boolean }} [options] diagram: the tab is a diagram, its words Mermaid text
 */
export function commentNotice(doc, tabTitle, comment, thread = null, { diagram = false } = {}) {
  const who = displayName(comment.author, comment.by);
  const on = comment.quote ?? thread?.quote ?? null;
  const root = comment.parent_id ?? comment.comment_id;
  return [
    `[Hub] ${who} ${comment.parent_id ? "replied on" : "commented on"} "${doc.title}" › ${tabTitle}${on ? `, on "${clip(oneLine(on), 160)}"` : ""}:`,
    "",
    comment.body,
    "",
    ...(diagram
      ? [
          `That tab is a diagram: its words are Mermaid text, and the quote is the box or arrow he pinned it to. Keep it architecture level (one responsibility a box). Read it: node ~/.claude/skills/t3-artifacts/artifact.mjs read ${doc.id} --tab <tab>`,
        ]
      : []),
    `Answer in the thread: node ~/.claude/skills/t3-artifacts/artifact.mjs comment ${doc.id} --reply ${root} "<your answer>" --author "<who you are>"`,
    `Or propose a change he accepts: node ~/.claude/skills/t3-artifacts/artifact.mjs suggest ${doc.id} <tab> --find "<exact words>" --replace "<new words>" --reply ${root} --author "<who you are>"`,
    `Never write over his text; all threads: node ~/.claude/skills/t3-artifacts/artifact.mjs comments ${doc.id}`,
  ].join("\n");
}

/**
 * The message the doc's chat gets for one editing session: what changed in each tab, in words.
 * @param {{ id: string, title: string }} doc
 * @param {{ by: string | null, from: number, to: number, tabs: { title: string, before: string, after: string }[] }} session
 * @param {(before: string, after: string) => { op: string, text: string }[]} diff
 */
export function editNotice(doc, session, diff) {
  const who = displayName(null, session.by);
  const lines = session.tabs.map(({ title, before, after }) => {
    const parts = diff(htmlText(before), htmlText(after))
      .filter((part) => part.op !== "same" && part.text.trim())
      .map((part) => `${part.op === "ins" ? "+" : "−"}"${clip(oneLine(part.text), 140)}"`);
    const shown = parts.slice(0, 6).join("  ");
    return `- ${title}: ${shown || "formatting only"}${parts.length > 6 ? `  (+${parts.length - 6} more)` : ""}`;
  });
  return [
    `[Hub] ${who} edited "${doc.title}" (v${session.from} → v${session.to}):`,
    ...lines,
    "",
    `His words stand; take them into your work. To propose a change: node ~/.claude/skills/t3-artifacts/artifact.mjs suggest ${doc.id} <tab> --find "<exact words>" --replace "<new words>" --author "<who you are>"`,
    `See it marked: node ~/.claude/skills/t3-artifacts/artifact.mjs versions ${doc.id}`,
  ].join("\n");
}
