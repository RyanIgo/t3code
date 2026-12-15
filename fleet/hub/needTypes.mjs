// Every Needs you entry has a type, and post-release entries wait for the live deploy.

/** The four types. No default action or deadline: each waits for Rigo's answer. */
export const NEED_TYPES = ["blocking", "question", "pre-release", "post-release"];

// The Needs you order (Rigo decided, 2026-12-14): by type first, in this order; change
// this one line to reorder. Only these four: "ready for review" is its own queue, not a type.
export const NEED_ORDER = ["blocking", "question", "pre-release", "post-release"];
// Within each type, what the repo's developer and maintenance agents raised comes first.
export const FIRST_ROLES = ["developer", "maintenance"];

const clip = (text, max) => {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? flat.slice(0, max) : flat;
};

/**
 * The type and its why / recommendation for a new block or question, or { error }. `fallback`
 * is the type an old entry without one is read as; a new one must say its type.
 * `item` false: not about one item (Agent asks, a chat's question), so it can't wait for a deploy.
 */
export function needFields(body, { item = true } = {}) {
  const type = body?.type;
  if (type === undefined || type === null || type === "")
    return {
      error: `Say what kind of ask this is: --type ${NEED_TYPES.join("|")} (blocking: you can't go on; question: a choice; pre-release: approve or acknowledge before it ships; post-release: test once it's live).`,
    };
  if (!NEED_TYPES.includes(type)) return { error: `type is one of ${NEED_TYPES.join(", ")}` };
  if (type === "post-release" && !item)
    return {
      error:
        "A post-release ask waits for its item's deploy: put it on the item (items ask <#n> …), not on Agent asks.",
    };
  const fields = { type };
  const why = clip(body.why, 300);
  const rec = clip(body.rec, 200);
  if (why) fields.why = why;
  if (rec) fields.rec = rec;
  return fields;
}

/** The type an entry is read as: its own, else what its source maps to (old data keeps loading). */
export function typeOf(entry, fallback) {
  return NEED_TYPES.includes(entry?.type) ? entry.type : fallback;
}

/**
 * Whether an item's deploy is confirmed live: the newest release batch carrying it (declined or
 * withdrawn ones aside) finished its deploy. A post-release entry stays off Needs you until then.
 */
export function itemLive(state, item) {
  const carrying = (state?.batches ?? []).filter(
    (batch) =>
      (batch.items ?? []).includes(item?.number) &&
      batch.status !== "declined" &&
      batch.status !== "withdrawn",
  );
  return carrying.at(-1)?.status === "used";
}

/** Needs you order: type, then developer/maintenance first, urgent, newest. */
export function byNeedOrder(a, b) {
  const rank = (need) => {
    const at = NEED_ORDER.indexOf(need.type);
    return at === -1 ? NEED_ORDER.length : at;
  };
  const first = (need) => (FIRST_ROLES.includes(need.role) ? 0 : 1);
  return (
    rank(a) - rank(b) ||
    first(a) - first(b) ||
    Number(b.urgent) - Number(a.urgent) ||
    String(b.at).localeCompare(String(a.at))
  );
}

// Entry rules (hub flag entryRules): a question or approval is a decision Rigo can make from the
// entry alone. "info" is a status with nothing to decide: it goes to the item's History instead.
export const INFO_TYPE = "info";

/** "Skip / decide later" and the like: always offered, never counted as a choice. */
export const isSkipChoice = (label) => /^\s*(skip|decide later)\b/i.test(String(label ?? ""));

// "Approve: ships batch #6 tonight", "Approve — ships…", "Approve - ships…".
const CHOICE = /^(.{1,60}?)\s*(?::|—|–|\s-)\s+(\S.*)$/;

/** One choice as { label, does }; `does` is empty when the text doesn't say. */
export function splitChoice(entry) {
  if (entry && typeof entry === "object")
    return { label: clip(entry.label, 120), does: clip(entry.does, 200) };
  const text = clip(entry, 300);
  const match = CHOICE.exec(text);
  return match
    ? { label: clip(match[1], 120), does: clip(match[2], 200) }
    : { label: text, does: "" };
}

const sameLabel = (a, b) => {
  const x = String(a ?? "")
    .toLowerCase()
    .replace(/\s*\(rec(ommended)?\)\s*$/, "")
    .trim();
  const y = String(b ?? "")
    .toLowerCase()
    .trim();
  return x !== "" && y !== "" && (x === y || x.startsWith(y) || y.startsWith(x));
};

const RULES_EXAMPLE =
  'e.g. items ask 12 "Ship the new search to everyone?" "Switch everyone: all users get it today" "Keep it for you: only you see it until Friday" --rec "Switch everyone" --why "…" --changes "Who sees the new search on the live app"';

/**
 * With the entry rules: the choices, recommendation and what it changes for a new question or
 * approval, or { error } saying what is missing. `choices` from the body, else the options
 * ("Label: what it does").
 */
export function entryFields(body) {
  const raw = Array.isArray(body?.choices) && body.choices.length ? body.choices : body?.options;
  const all = (Array.isArray(raw) ? raw : []).map(splitChoice).filter((c) => c.label);
  const real = all.filter((c) => !isSkipChoice(c.label));
  if (real.length < 2)
    return {
      error: `A question or approval needs at least two choices, each saying what it does ("Approve: ships batch #6 tonight"). If nothing needs deciding, it's a status: --type info puts it on the item's History. ${RULES_EXAMPLE}`,
    };
  const vague = real.filter((c) => !c.does).map((c) => `"${c.label}"`);
  if (vague.length)
    return {
      error: `Say what each choice does, as "Label: what it does": ${vague.join(", ")}. ${RULES_EXAMPLE}`,
    };
  const rec = clip(body?.rec, 200);
  const recommended = real.find((c) => sameLabel(rec, c.label));
  if (!recommended)
    return {
      error: `Recommend one of the choices with --rec (${real.map((c) => `"${c.label}"`).join(", ")}). ${RULES_EXAMPLE}`,
    };
  const changes = clip(body?.changes, 300);
  if (!changes)
    return {
      error: `Say what it changes with --changes (what Rigo's answer changes, for whom). ${RULES_EXAMPLE}`,
    };
  return {
    options: all.map((c) => c.label),
    choices: all.map((c) => (c.does ? { label: c.label, does: c.does } : { label: c.label })),
    rec: recommended.label,
    changes,
  };
}

// Words that carry no meaning when comparing two questions.
const STOP = new Set(
  "the and for you your how what when where which who why does did can could should would will with this that from into have has had are was were not but its it's our out any all get got give want need needs about them they then than there their via also only just".split(
    " ",
  ),
);

const contentWords = (text) =>
  new Set(
    String(text ?? "")
      .toLowerCase()
      .replace(/\(rec[^)]*\)/g, " ")
      .match(/[a-z0-9]+/g)
      ?.filter((word) => word.length >= 3 && !STOP.has(word)) ?? [],
  );

/** Whether two questions ask the same thing: most of the shorter one's words are in the other. */
export function sameQuestion(a, b) {
  const x = contentWords(a);
  const y = contentWords(b);
  if (x.size === 0 || y.size === 0) return false;
  let shared = 0;
  for (const word of x) if (y.has(word)) shared += 1;
  return shared >= 4 && shared / Math.min(x.size, y.size) >= 0.6;
}
