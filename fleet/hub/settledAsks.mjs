// The Me list keeps up with the chats (hub flag askSettles, 191): the steps an ask can carry, the
// key "Already answered" closes an entry by, and release asks Rigo put away until they change.

export const MAX_STEPS = 10;
const STEP_TEXT = 300;
const STEP_URL = 2000;

const flat = (value, max) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const webLink = (raw) => {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

/** A new ask's checklist: { steps } (empty when it names none) or { error } for the agent. */
export function stepsOf(body) {
  if (body?.steps === undefined || body.steps === null) return {};
  if (!Array.isArray(body.steps)) return { error: "steps is a list of { text, url }." };
  const steps = [];
  for (const raw of body.steps) {
    const text = flat(raw?.text, STEP_TEXT);
    const url = String(raw?.url ?? "").trim();
    if (!text && !url) continue;
    if (!text)
      return { error: `Say what to do at ${flat(url, 120)}: each step is words, then its link.` };
    if (url && (url.length > STEP_URL || !webLink(url)))
      return { error: `A step's link starts with http:// or https://, not "${flat(url, 120)}".` };
    steps.push(url ? { text, url } : { text });
  }
  if (steps.length > MAX_STEPS)
    return { error: `At most ${MAX_STEPS} steps on one ask (this has ${steps.length}).` };
  return steps.length ? { steps } : {};
}

/**
 * The key `ask-settled` closes an entry by, or null when it can't be put away: a held deploy needs
 * his Approve or Decline, and failed deploys, stalls and the hub's own entries clear themselves.
 */
export function settleKeyOf(need) {
  if (typeof need?.batch === "string") return `r-${need.batch}`;
  if (typeof need?.chatAsk === "string") return `c-${need.chatAsk}`;
  if (!need?.item || need.stalled || need.deploy !== undefined || need.finding !== undefined)
    return null;
  if (typeof need.question === "string") return `q-${need.question}`;
  return /^Go-ahead to deploy:/.test(need.text ?? "") ? null : `b-${need.at}`;
}

/** Puts `settleKey` on the entries that offer "Already answered". */
export function withSettleKeys(entries) {
  for (const entry of entries) {
    const key = settleKeyOf(entry);
    if (key) entry.settleKey = key;
  }
  return entries;
}

/** What a release ask says now; a different answer brings a put-away one back. */
const releaseSign = ({ items, notPassed = [] }) =>
  JSON.stringify([items.toSorted((a, b) => a - b), notPassed.toSorted((a, b) => a - b)]);

/** Whether Rigo put this release ask away and it hasn't changed since. */
export const releasePutAway = (state, batch, release) =>
  state?.releaseSettled?.[batch]?.sign === releaseSign(release);

/** Remembers that Rigo put release ask `batch` away; it is never approved by this. */
export function putReleaseAway(state, batch, release, at) {
  const kept = Object.entries(state.releaseSettled ?? {}).filter(([key]) => key !== batch);
  state.releaseSettled = Object.fromEntries([
    ...kept.slice(-19),
    [batch, { at, sign: releaseSign(release) }],
  ]);
}
