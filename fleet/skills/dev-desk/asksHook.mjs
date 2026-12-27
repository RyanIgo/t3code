// The end-of-turn check (#6, stale asks): desk.mjs `asks --hook` runs as a Claude Stop hook in
// every chat on a fleet machine. It reads what this chat still has in Rigo's court and, when
// something is open, asks the agent once to clear what the turn settled. Pure parts, for tests.

/** When the current turn began: the last message a person (or a wake) sent, from the transcript. */
export function turnStartedAt(transcript) {
  const lines = String(transcript ?? "")
    .trim()
    .split("\n")
    .reverse();
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type !== "user" || entry.isMeta || typeof entry.timestamp !== "string") continue;
    const content = entry.message?.content;
    // Tool results come back as "user" entries too; a prompt is text.
    const prompt =
      typeof content === "string" ||
      (Array.isArray(content) && content.some((part) => part?.type === "text"));
    if (prompt) return entry.timestamp;
  }
  return null;
}

const oneLine = (text, max = 140) => {
  const line = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** The text of this turn's last reply (the assistant's final text), from the transcript. */
export function lastReplyText(transcript) {
  const lines = String(transcript ?? "")
    .trim()
    .split("\n")
    .reverse();
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type === "user") {
      const content = entry.message?.content;
      const prompt =
        typeof content === "string" ||
        (Array.isArray(content) && content.some((part) => part?.type === "text"));
      if (prompt && !entry.isMeta) return "";
      continue;
    }
    if (entry?.type !== "assistant") continue;
    const parts = Array.isArray(entry.message?.content) ? entry.message.content : [];
    const text = parts
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n")
      .trim();
    if (text) return text;
  }
  return "";
}

const NEEDS_YOU = /^\s*(?:#+\s*)?(?:\*\*)?needs you(?:\*\*)?\s*:?\s*(?:\*\*)?\s*(.*)$/i;
const LIST_ITEM = /^\s*(?:\d+[.)]|[-*•])\s+(.+)$/;

/**
 * What a reply asks Rigo (#54): the items of its "Needs you" list, or, with no list, the
 * questions in its last paragraph. Plain text, one line each.
 */
export function questionsInReply(reply) {
  const lines = String(reply ?? "").split("\n");
  const start = lines.findIndex((line) => NEEDS_YOU.test(line));
  if (start !== -1) {
    const found = [];
    const inline = NEEDS_YOU.exec(lines[start])[1].trim();
    if (inline)
      found.push(...inline.split(/\s+(?=\d+[.)]\s)/).map((part) => part.replace(LIST_ITEM, "$1")));
    for (const line of lines.slice(start + 1)) {
      if (!line.trim()) {
        if (found.length > 0) break;
        continue;
      }
      const item = LIST_ITEM.exec(line);
      if (item) found.push(item[1]);
      else if (/^\s{2,}\S/.test(line) && found.length > 0) continue;
      else break;
    }
    // Whole lines; the check reads all of them and only the display is cut short.
    return found
      .map((text) => oneLine(text, Infinity))
      .filter((text) => text && !text.endsWith(":"));
  }
  const paragraphs = String(reply ?? "")
    .trim()
    .split(/\n\s*\n/);
  const last = paragraphs.at(-1) ?? "";
  if (/```/.test(last)) return [];
  return last
    .split(/(?<=[?])\s+|\n/)
    .map((part) => part.replace(LIST_ITEM, "$1").trim())
    .filter((part) => part.endsWith("?"))
    .map((part) => oneLine(part, Infinity));
}

/**
 * The Work Item numbers a line points at, ignoring the numbers inside PR and issue links.
 */
export function itemRefs(text) {
  const plain = String(text ?? "").replace(/\[(?:PR|Issue)\b[^\]]*\]/gi, "");
  // "#N", and "Work Item 54" written out. A bare "item 3" is too common in plain prose
  // ("item 3 of the plan") to mean a Work Item.
  return [...plain.matchAll(/(?<![\w/])#(\d+)\b|\bwork\s+item\s+#?(\d+)\b/gi)].map((match) =>
    Number(match[1] ?? match[2]),
  );
}

/**
 * Whether this chat's replies go to another agent rather than to Rigo: a delegated task
 * (T3 names its thread `thread:delegated-task:…`) or a chat the hub knows has a parent (`parent`
 * in its /fleet/asks answer). A helper's questions reach Rigo through `items block`/`items ask`,
 * which wake its dev thread first; its final report is read by that dev thread, not by Rigo.
 */
export function isHelperChat(threadId, parent = null) {
  return Boolean(parent) || String(threadId ?? "").startsWith("thread:delegated-task:");
}

/** How long the end-of-turn check's backup questions stay good (one turn, not days). */
export const PENDING_MAX_MS = 30 * 60_000;

/** Whether a pending backup (`{ at }`) is from too long ago to post now. */
export function stalePending(pending, nowMs = Date.now()) {
  const at = Date.parse(pending?.at ?? "");
  return Number.isNaN(at) || nowMs - at > PENDING_MAX_MS;
}

// An allowlist: a line is quiet only when every clause just points at what already waits on
// Rigo ("Test cards waiting on you: #N card times"). Any other clause keeps it an ask: a little
// noise beats a lost question. A clause that says "card" names only cards waiting on him.
const CARD_MENTION = /\bcards?\b/i;
const POINTER_WORDS = new Set(
  `please can could would you try test tests testing check run through go look at open the a an all
  these those them it new card cards waiting wait ready posted up is are on in for to of your
  preview previews phone computer hub list needs work item items now there here when whenever
  one two three four five six seven eight nine ten both each every`.split(/\s+/),
);
// Words a short card label ("card times", "database-down banner") never needs: an ask hides here.
const LABEL_DENY =
  /\b(?:i|me|my|we|us|you|your|can|could|should|shall|would|will|may|might|must|do|does|did|ok|okay|yes|no|please|tell|let|know|confirm|approve|deploy|ship|merge|release|launch|turn|switch|enable|disable|decide|choose|pick|prefer|whether|which|what|when|why|how|go|ahead|flag)\b/i;

/** A reply line split into clauses: sentences, ";", ", then", "and then", "and". */
export function clausesOf(text) {
  return String(text ?? "")
    .split(/(?<=[.?!])\s+|;\s*|,?\s+and\s+then\s+|,\s*then\s+|\s+then\s+|,?\s+and\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Every number a pointer clause names: "#N", and bare numbers too ("test card 999",
 * "Work Item 54"). A pointer has no other use for digits, so each one must be a known item.
 */
export function clauseNumbers(text) {
  return [...String(text ?? "").matchAll(/#(\d+)\b|(?<![\w#])(\d+)(?!\w)/g)].map((match) =>
    Number(match[1] ?? match[2]),
  );
}

const isLabel = (text) => {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length <= 4 && !LABEL_DENY.test(text) && !/[?]/.test(text);
};

/** "#N card times", "#N", "date filter": one entry of a card list. */
const isListEntry = (entry) => {
  const text = entry.trim();
  if (!text) return true;
  const ref = /^#\d+\b(.*)$/.exec(text);
  return ref ? isLabel(ref[1]) : isLabel(text);
};

/** A clause that is only a list ("#N, #N, #N"), continuing the pointer before it. */
const isListOnly = (clause) =>
  /#\d+/.test(clause) &&
  clause.split(",").every((entry) => /^\s*#\d+/.test(entry) && isListEntry(entry));

// Words an item pointer's head may use besides the card pointer's: "Still open from earlier: #34".
const ITEM_WORDS = new Set([...POINTER_WORDS, "still", "open", "from", "earlier", "verify"]);

const headWords = (head) =>
  head
    .toLowerCase()
    .replace(/\[(?:pr|issue)\b[^\]]*\]/g, " ? ")
    .replace(/#?\d+\b/g, " ")
    .replace(/[,—–-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

/**
 * What one clause points Rigo at: "card" (card wording; every number a waiting card), "item"
 * (no card wording; every number a waiting Work Item), or null. `previous`: the kind before it,
 * which a bare list ("#N, #N and #N") continues.
 */
export function pointerKind(clause, { cards, waiting, previous = null }) {
  let text = String(clause ?? "")
    .trim()
    .replace(/[.!]+$/, "");
  const numbers = clauseNumbers(text);
  // A parenthetical is allowed only as a list of short labels: "(date filter, export, times)".
  const parens = [...text.matchAll(/\(([^)]*)\)/g)].map((match) => match[1]);
  if (!parens.every((inner) => inner.split(",").every(isListEntry))) return null;
  text = text.replace(/\([^)]*\)/g, " ").trim();
  if (/[?()]/.test(text)) return null;
  const within = (set) => numbers.every((number) => set.has(number));
  if (previous && isListOnly(text))
    return within(previous === "card" ? cards : waiting) ? previous : null;
  const colon = text.indexOf(":");
  const head = colon === -1 ? text : text.slice(0, colon);
  const tail = colon === -1 ? "" : text.slice(colon + 1);
  const words = headWords(head);
  if (CARD_MENTION.test(text)) {
    // Card wording makes it a card pointer, never an item pointer.
    if (cards.size === 0 || !within(cards) || !CARD_MENTION.test(head)) return null;
    if (!words.every((word) => POINTER_WORDS.has(word))) return null;
    return tail.split(",").every(isListEntry) ? "card" : null;
  }
  // A waiting item: "Test #54 on your computer: ask an agent a question". Its tail says what to
  // do with that item; it may not ask him anything.
  if (numbers.length === 0 || !within(waiting)) return null;
  if (!words.every((word) => ITEM_WORDS.has(word))) return null;
  // "Still open from earlier: #34": with no number before the colon, the tail is only a list.
  if (clauseNumbers(head).length === 0) return isListOnly(tail) ? "item" : null;
  return LABEL_DENY.test(tail) ? null : "item";
}

/**
 * Whether a reply line only points Rigo at what is already on his list: every clause a
 * card or item pointer, every number checked against its own kind. No whole-line pass.
 */
export function onlyPointers(text, { waiting = [], cards = null } = {}) {
  const sets = {
    cards: new Set(Array.isArray(cards) ? cards : []),
    waiting: new Set(waiting ?? []),
  };
  // Dev thread's decision: pointers are statements. A line with a
  // question mark anywhere is never exempted here; only "?"-free lines can be pointers.
  if (String(text ?? "").includes("?")) return false;
  const clauses = clausesOf(withoutMarkdown(text));
  if (clauses.length === 0) return false;
  let previous = null;
  for (const clause of clauses) {
    previous = pointerKind(clause, { ...sets, previous });
    if (!previous) return false;
  }
  return true;
}

// Words that carry no meaning when comparing two questions (the hub's copy: needTypes.mjs).
const STOP = new Set(
  "the and for you your how what when where which who why does did can could should would will with this that from into have has had are was were not but its our out any all get got give want need needs about them they then than there their via also only just rec recommended please".split(
    " ",
  ),
);

const contentWords = (text) =>
  new Set(
    (
      String(text ?? "")
        .toLowerCase()
        .replace(/\(rec[^)]*\)/g, " ")
        .replace(/https?:\/\/\S+/g, " ")
        .match(/[\p{L}\p{N}]+/gu) ?? []
    ).filter((word) => word.length >= 3 && !STOP.has(word)),
  );

/** Whether a reply line asks what was filed, in the same words or most of them. */
function asksFiled(line, filed, { now }) {
  const a = contentWords(line);
  const b = contentWords(filed);
  if (a.size === 0 || b.size === 0) return false;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  if (shared === a.size && shared === b.size) return true;
  const part = shared / Math.min(a.size, b.size);
  // What this turn filed is likelier the same ask, so it needs less in common.
  return now
    ? (shared >= 3 && part >= 0.5) || (shared >= 2 && part === 1)
    : shared >= 4 && part >= 0.6;
}

/** The parts of a line that ask something; a part that only explains needs no match. */
function askingParts(line) {
  const parts = lineParts(line.replace(/\((?:rec|i recommend)[^)]*\)/gi, " ")).filter(
    (part) => !/^(?:rec\b|recommend|i recommend)/i.test(part),
  );
  const asking = parts.filter((part) => part.includes("?") || LABEL_DENY.test(part));
  return asking.length ? asking : parts;
}

const APPROVE_REF =
  /^(?:please\s+)?(?:approve|allow|answer|decide|review|mark)\b(?:\s+(?:or\s+decline|the|question|approval|ask|mockup|page|on|for|work\s+item))*\s+#?\d+(?:\s*(?:,|and|&)\s*#?\d+)*(?:\s+(?:on|in|from)\s+(?:your|the)\s+(?:me|needs\s+you|hub|phone|list)(?:\s+list)?)?\s*[.!]?$/i;

/**
 * Whether a line only sends him to entries already on his list: "Approve #12", "Answer the question
 * on #12 and #14", or a page to mark by its link. Any question mark keeps it an ask.
 */
function pointsAtFiled(line, filed) {
  const plain = withoutMarkdown(line);
  if (plain.includes("?")) return false;
  const numbers = clauseNumbers(plain.replace(/https?:\/\/\S+/g, " "));
  const on = new Set(
    filed.filter((entry) => entry.kind !== "card" && entry.item).map((entry) => entry.item),
  );
  if (APPROVE_REF.test(plain)) return numbers.length > 0 && numbers.every((n) => on.has(n));
  const pages = filed.filter((entry) => entry.url && line.includes(entry.url));
  return pages.length > 0 && clausesOf(plain).length === 1 && numbers.every((n) => on.has(n));
}

/**
 * The reply lines nothing filed covers. Each line stands on its own: it has the words of something
 * filed, or it names the item of something this turn filed, which covers one line and no more.
 */
function unmatched(lines, filed, since) {
  const now = filed.filter((entry) => since && entry.at >= since && entry.kind !== "card");
  const used = new Set();
  const left = lines.filter((line) => {
    if (pointsAtFiled(line, filed)) return false;
    // A line with two asks is covered only when each one is.
    const parts = askingParts(line);
    return (
      !(parts.length > 0) ||
      !parts.every((part) => {
        const hit = filed.find(
          (entry) =>
            // Test cards and pages to mark ask him nothing else, so a question is never one of them.
            (!["card", "review"].includes(entry.kind) ||
              !(part.includes("?") || LABEL_DENY.test(part))) &&
            asksFiled(part, entry.text, { now: now.includes(entry) && !used.has(entry) }),
        );
        if (hit) used.add(hit);
        return Boolean(hit);
      })
    );
  });
  return left.filter((line) => {
    if (askingParts(line).length > 1) return true;
    const refs = itemRefs(line);
    const hit = now.find((entry) => !used.has(entry) && refs.includes(entry.item));
    if (hit) used.add(hit);
    return !hit;
  });
}

/**
 * The questions in this turn's reply that were filed nowhere (#54). A line that only points
 * at Work Items already waiting on Rigo (an untested card, a raised block) is filed already.
 * `filed`: everything this chat has on his list, matched line by line; null from an older hub,
 * where anything filed this turn covers the whole reply.
 */
export function unfiledQuestions({
  asks,
  startedAt,
  reply,
  waiting = [],
  batches = null,
  cards = null,
  filed = null,
}) {
  const perLine = Array.isArray(filed);
  const raisedNow = (asks ?? []).some(
    (ask) => ask.kind !== "chat" && startedAt && ask.at && ask.at >= startedAt,
  );
  if (raisedNow && !perLine) return [];
  // #98 gap 8: release batches already on Rigo's list for his Approve (`null`: an older hub).
  const proposed = Array.isArray(batches) ? new Set(batches) : null;
  const open = questionsInReply(reply).filter((text) => {
    const plain = withoutMarkdown(text);
    // #98: a line that names any release batch is filed only when every part of it is purely
    // "approve batch #N" for a batch already on his list (the hub lists each for his Approve).
    // Anything else on that line keeps the whole line an ask; when unsure, flag.
    if (proposed && BATCH_MENTION.test(plain))
      return !lineParts(plain).every((part) => approvalOnly(part, proposed));
    // Filed already only when every clause just points at what waits on Rigo (test
    // cards, or Work Items with a card, block or question open) and every number it names is one
    // of those. Naming a waiting item doesn't cover a question beside it. `cards` null: an older
    // hub; only item pointers count.
    return !onlyPointers(text, { waiting, cards });
  });
  return perLine ? unmatched(open, filed, startedAt) : open;
}

/**
 * #98: a reply line split into its separate asks: sentences, semicolons, and clauses joined by
 * ", and" / ", also" / ", plus". A bare "and" doesn't split: "approve batch #6 and decide X"
 * stays one ask, and is flagged.
 */
export function lineParts(text) {
  return String(text ?? "")
    .split(/(?<=[?!.;])\s+|,\s*(?:and|also|plus)\s+/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

const BATCH_MENTION = /\bbatch(?:es)?\b/i;

/** Bold, italics and code marks dropped, so "**batch #6**" reads as "batch #6". */
function withoutMarkdown(text) {
  return String(text ?? "").replace(/[*`]|(?<!\w)_+|_+(?!\w)/g, "");
}

const APPROVAL_ONLY =
  /^(?:please\s+)?approve\s+(?:the\s+)?(?:release\s+)?batch\s+#?(\d+)(?:\s*\(\s*#\d+(?:\s*[,+&]\s*#\d+)*\s*\))?(?:\s+(?:on|in|from)\s+(?:the\s+|your\s+)?(?:hub|phone|deploys(?:\s+view)?|needs you(?:\s+list)?))?\s*[.?!;,]?$/i;

/** #98: whether a part only asks Rigo to approve a batch already on his list, and nothing else. */
export function approvalOnly(part, proposed) {
  const match = APPROVAL_ONLY.exec(String(part ?? "").trim());
  return Boolean(match) && proposed.has(Number(match[1]));
}

/**
 * #76: the asks from before this turn that are due a reminder: never reminded (`remindedAt`, the
 * hub's record shared with its settle check), or Rigo has written in the chat since the last one.
 * Once per ask per Rigo message; nothing new from him, nothing to say.
 */
export function asksToRemind({ asks, startedAt, rigoSpokeAt = null }) {
  const spoke = rigoSpokeAt ? Date.parse(rigoSpokeAt) : Number.NaN;
  return (asks ?? []).filter((ask) => {
    // Filed this turn: due only once he has spoken since (a pop-up answered while it ran).
    if (startedAt && ask.at && ask.at >= startedAt && !(spoke > Date.parse(ask.at))) return false;
    if (!ask.remindedAt) return true;
    return !Number.isNaN(spoke) && spoke > Date.parse(ask.remindedAt);
  });
}

// "Next: …" opening a line, bold or not: the marker the check finds the prompt by.
const NEXT_LINE = /^\s*(?:[-*•]\s+)?(?:\*\*)?next(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i;

// The three ways a reply hands Rigo the next step.
const DONE_FORM = /\bwork items are (?:all )?done\b|\bhow would you like me to proceed\b/i;
const REVIEW_FORM =
  /^(?:please\s+)?(?:test|review|try|check|look at|mark up|mark)\b(?:(?!\.\s)[^])*#\d+/i;
const ITEM_REF = /#\d+\b/;
const CARD_WAITING = /\btest card\b|\bto (?:test|review)\b/i;

// "Doing: <the change> · on #<item> (<milestone>)", the reply's very last line.
const DOING_LINE = /^\s*(?:[-*•]\s+)?(?:\*\*)?doing(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i;
const DOING_FORM = /^(?:nothing\b.*|.+\s·\s+on\s+#\d+\b.*)$/i;

/** The reply without its closing Doing line, so the Next line above it is read as before. */
function withoutDoing(reply) {
  const lines = String(reply ?? "")
    .trimEnd()
    .split("\n");
  return DOING_LINE.test(lines.at(-1) ?? "") ? lines.slice(0, -1).join("\n") : String(reply ?? "");
}

/**
 * What is wrong with the reply's closing Doing line: "missing" (the last line isn't one),
 * "unclear" (not "<the change> · on #<item> (<milestone>)", nor "nothing …") or null. An empty
 * reply is left alone.
 */
export function doingLineProblem(reply) {
  const text = String(reply ?? "").trim();
  if (!text) return null;
  const last = DOING_LINE.exec(text.split("\n").at(-1) ?? "");
  if (!last) return "missing";
  return DOING_FORM.test(withoutMarkdown(last[1]).trim()) ? null : "unclear";
}

const DOING_FORMS = [
  'End the reply with one last line: "Doing: <the change in plain words> · on #<item> (<milestone>)", e.g. "Doing: the item opens from the line above each card · on #225 (Your turn, M1)". Leave out the milestone when the item has none.',
  'With nothing under way: "Doing: nothing until you say". Keep working after it; don\'t wait for a reply.',
].join("\n");

/** Where the reply's Next line starts in its last non-empty paragraph, or null. */
function nextLineAt(reply) {
  const paragraphs = withoutDoing(reply)
    .trim()
    .split(/\n\s*\n/)
    .filter((part) => part.trim());
  const lines = (paragraphs.at(-1) ?? "").split("\n");
  const start = lines.findIndex((line) => NEXT_LINE.test(line));
  return start === -1 ? null : { paragraphs, lines, start };
}

/**
 * The reply's Next line, from its last non-empty paragraph: { kind, text }, kind "review" (a
 * Work Item for Rigo to test or review), "working" (the item it ties back to and what is being
 * done), "done" (nothing in flight: how would he like it to proceed) or "unclear"; null when that
 * paragraph has none. The text is the line and the lines under it, as one line.
 */
export function nextLineOf(reply) {
  const found = nextLineAt(reply);
  if (!found) return null;
  const { lines, start } = found;
  const rest = NEXT_LINE.exec(lines[start])[1];
  const text = oneLine(withoutMarkdown([rest, ...lines.slice(start + 1)].join(" ")), 300);
  const kind = DONE_FORM.test(text)
    ? "done"
    : REVIEW_FORM.test(text)
      ? "review"
      : ITEM_REF.test(text) && CARD_WAITING.test(text)
        ? "review"
        : ITEM_REF.test(text)
          ? "working"
          : "unclear";
  return { kind, text };
}

/**
 * The reply as the unfiled-question check reads it: with the Next line asked for, that line is
 * the prompt itself ("How would you like me to proceed?" is not a question to file).
 */
export function replyForAsks(reply, nextLine = null) {
  if (!nextLine?.on) return reply;
  const found = nextLineAt(reply);
  if (!found) return reply;
  const kept = found.lines.slice(0, found.start).join("\n");
  return [...found.paragraphs.slice(0, -1), ...(kept.trim() ? [kept] : [])].join("\n\n");
}

// The hub sees helpers and releases, not a machine's scheduled tasks: a line that names one is
// taken at its word.
const NAMES_SCHEDULED = /\bschedul(?:e|ed|ing)\b/i;

/**
 * What is wrong with the reply's Next line: "missing", "unclear" (none of the three forms),
 * "unbacked" (work under way while nothing runs for the chat) or null. `backed`: whether a helper
 * or release runs for it; null when the hub didn't say. An empty reply is left alone.
 */
export function nextLineProblem({ reply, backed = null }) {
  if (!String(reply ?? "").trim()) return null;
  const next = nextLineOf(reply);
  if (!next) return "missing";
  if (next.kind === "unclear") return "unclear";
  if (next.kind === "working" && backed === false && !NAMES_SCHEDULED.test(next.text))
    return "unbacked";
  return null;
}

const NEXT_FORMS = [
  'End the reply with a last paragraph that starts "Next:" and prompts Rigo in one of three ways:',
  '(a) a Work Item for him to review or test: "Next: test #<n> <title> on the preview";',
  `(b) the item this work ties back to and what you're doing: "Next: #<n> <title>: <what I'm doing>, you'll hear when <when>" (only while a helper or release you started is running);`,
  '(c) when nothing is in flight: "Next: Our current work items are done. How would you like me to proceed?", optionally offering the top New item ("Start #<n> <title>? (rec: …)").',
].join("\n");

/**
 * The Stop hook's answer: null (let the turn end) or { decision: "block", reason }. Only in a T3
 * chat, never on the hook's own continuation (stop_hook_active: once per turn). The agent owns its
 * asks: it files each new question on a Work Item (that is what reaches Rigo) and clears the ones
 * that are settled; the hook only reminds it.
 */
export function stopHookDecision({
  input,
  threadId,
  asks,
  startedAt,
  reply,
  waiting = [],
  rigoSpokeAt = null,
  batches = null,
  cards = null,
  parent = null,
  filed = null,
  nextLine = null,
  doingLine = null,
}) {
  if (!threadId || input?.stop_hook_active) return null;
  const older = asksToRemind({ asks, startedAt, rigoSpokeAt });
  // A helper's reply goes to its dev thread, which files what reaches Rigo.
  const helper = isHelperChat(threadId, parent);
  const unfiled = helper
    ? []
    : unfiledQuestions({
        asks,
        startedAt,
        reply: replyForAsks(reply, nextLine),
        waiting,
        batches,
        cards,
        filed,
      });
  // With the hub's flag on (`nextLine` from its /fleet/asks answer).
  const next = nextLine?.on && !helper ? nextLineProblem({ reply, backed: nextLine.backed }) : null;
  const doing = doingLine?.on && !helper ? doingLineProblem(reply) : null;
  if (older.length === 0 && unfiled.length === 0 && !next && !doing) return null;
  const reason = [];
  if (unfiled.length > 0)
    reason.push(
      `Before you finish: your reply asks Rigo ${unfiled.length === 1 ? "this" : "these"}, and nothing reached him (he may never read the chat):`,
      ...unfiled.map((text) => `- "${oneLine(text)}"`),
      'File each one now, in one short line, on its Work Item: `items ask <#n> "<question>" "<choice>" "<choice>"` or `items block <#n> approval|question "<what you need>"`; one not about a single item goes on Agent asks: `items ask-general "<question>" "<choice>" "<choice>"`. That puts it on his Needs you list and phone; clear it yourself once he answers. If it is already on his list or needs no answer from him, run `asks none`. Otherwise they go to his Needs you list as they are (on Agent asks when they name no item).',
    );
  if (older.length > 0)
    reason.push(
      `${reason.length > 0 ? "Also" : "Before you finish"}: this chat still has ${older.length === 1 ? "this" : "these"} in Rigo's court.`,
      ...older.map(
        (ask) =>
          `- ${ask.label}: "${oneLine(ask.text)}" → clear: \`${ask.clear}\` · rewrite: \`${ask.rewrite}\``,
      ),
      "Clear each one he answered or this turn settled. Rewrite any that changed, in one short line. Leave the rest.",
    );
  const lead = () => (reason.length > 0 ? "Also" : "Before you finish");
  if (next === "missing")
    reason.push(`${lead()}: your reply doesn't end by telling Rigo what's next.`, NEXT_FORMS);
  if (next === "unclear")
    reason.push(`${lead()}: your Next line isn't one of the three prompts.`, NEXT_FORMS);
  if (next === "unbacked")
    reason.push(
      `${lead()}: your Next line says work is under way, but no helper or release is running for this chat, so nothing will bring it back. Start what backs it (a helper, or a scheduled task named on the line), or use another form.`,
      NEXT_FORMS,
    );
  if (doing === "missing")
    reason.push(`${lead()}: your reply doesn't end with its Doing line.`, DOING_FORMS);
  if (doing === "unclear")
    reason.push(`${lead()}: your Doing line isn't in its form.`, DOING_FORMS);
  reason.push("Then finish; don't mention this check.");
  return { decision: "block", reason: reason.join("\n") };
}

/**
 * The last resort (#54), on the hook's continuation: the questions it flagged still reach Rigo
 * when the agent filed nothing and didn't say none needed an answer.
 */
export function backupQuestions({ pending, asks, handled, filed = null }) {
  if (!pending || handled || !Array.isArray(pending.questions)) return [];
  // Each question stands on its own: filing one doesn't cover the others.
  if (Array.isArray(filed)) return unmatched(pending.questions, filed, pending.at);
  const any = (asks ?? []).some((ask) => ask.kind !== "chat" && ask.at && ask.at >= pending.at);
  return any ? [] : pending.questions;
}

/**
 * #90: where the end-of-turn check's backup questions go. A question that names no Work Item is
 * filed on the chat's pinned Agent asks entry (`general`); one that names an item stays a "from
 * chat" ask (`chat`).
 */
export function splitBackup(questions) {
  const general = [];
  const chat = [];
  for (const text of questions ?? []) (itemRefs(text).length === 0 ? general : chat).push(text);
  return { general, chat };
}

/**
 * A question id as `items show` prints it: the shortest prefix (8 characters or more) no other
 * question on the item shares, so unask, answer and escalate take it as printed. The hub keeps
 * its own copy (fleet/hub/questionIds.mjs).
 */
export function shortQuestionId(item, id) {
  const full = String(id ?? "");
  const others = (item?.comments ?? [])
    .filter((c) => c.kind === "question" && c.id !== full)
    .map((c) => String(c.id));
  for (let n = 8; n < full.length; n++) {
    const prefix = full.slice(0, n);
    if (!others.some((other) => other.startsWith(prefix))) return prefix;
  }
  return full;
}

/**
 * #90: the chat's pinned Agent asks entry in `items show`: its open questions (ids for unask,
 * helper questions waiting on the dev thread) and Rigo's latest decisions there.
 */
export function agentAsksLines(general) {
  if (!general) return [];
  const comments = general.comments ?? [];
  const open = comments.filter((c) => c.kind === "question" && !c.answer && !c.withdrawnAt);
  const decided = comments.filter((c) => c.kind === "decided").slice(-5);
  if (open.length === 0 && decided.length === 0) return [];
  const lines = [`\nAgent asks (questions not about one item; ref "asks")`];
  for (const card of open)
    lines.push(
      `      ${card.routed && !card.escalatedAt ? "HELPER QUESTION (with you: answer or escalate)" : card.skipped ? "open question (Rigo skipped it for now: still open)" : "open question"} ${shortQuestionId(general, card.id)}: ${card.text}${card.options?.length ? `  [${card.options.join(" | ")}]` : ""}`,
    );
  for (const entry of decided)
    lines.push(
      `      DECIDED ${entry.at.slice(0, 10)}: ${entry.text}${entry.source ? ` (${entry.source})` : ""}`,
    );
  return lines;
}

/** After `items decided`: the question it closed, or the open ones it might have answered. */
export function decidedLines(answer, { item, answers }) {
  const settles = answer?.settles;
  if (!settles)
    return answers && answers !== "none"
      ? ["This hub doesn't close questions from a decision yet: clear it with items unask."]
      : [];
  if (settles.closed) return [`Closed its question ${settles.closed.id}: "${settles.closed.text}"`];
  if (answers === "none" || !settles.open?.length) return [];
  return [
    `Closed no question: ${settles.open.length} are open there. If this answers one, clear it: \`items unask ${item} <id>\`, or \`items unblock ${item}\` for "block" (next time, --answers <id>):`,
    ...settles.open.map((ask) => `- ${ask.id}: "${ask.text}"`),
  ];
}
