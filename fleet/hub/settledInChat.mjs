// What Rigo settled in a chat never comes back to him as "waiting on you". Pure parts: the
// match between a pop-up he answered and the copy filed on an item, the questions that only ask
// him to confirm, and the reply questions the end-of-turn backup must not file.

import { contentWords, sameQuestion } from "./needTypes.mjs";

const plainWords = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}#]+/gu, " ")
    .trim();

/** The Work Item numbers a text names ("#n" or "#n Artifacts button:"). */
export const itemRefsIn = (text) =>
  new Set([...String(text ?? "").matchAll(/(?<![\w/])#(\d{1,5})\b/g)].map((m) => Number(m[1])));

/** A pop-up's choice as Rigo picked it: the dialog adds "(Recommended)" to its pick. */
export const choiceLabel = (answer) =>
  String(answer ?? "")
    .replace(/\s*\(recommended\)\s*$/i, "")
    .trim()
    .toLowerCase();

/**
 * Whether two wordings ask the same thing. Agents file a one-line copy on the item and ask the
 * pop-up with more around it ("#n: …", context, a link), so equal words are rare. Short
 * questions ("Which tests are yours?") count only when every one of their words is in the other.
 */
export function asksAlike(a, b, { sameItem = false } = {}) {
  if (plainWords(a) && plainWords(a) === plainWords(b)) return true;
  if (sameQuestion(a, b)) return true;
  const x = contentWords(a);
  const y = contentWords(b);
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  if (small.size < 2) return false;
  let shared = 0;
  for (const word of small) if (big.has(word)) shared += 1;
  // Both name the same item: a reworded copy ("…for a week?" vs "…new way of working for a week?").
  return shared / small.size >= (sameItem ? 0.6 : 0.8);
}

/**
 * The one open ask a pop-up question answers, or null when none or more than one could be it.
 * `open`: { entry, item, kind } as openAsksOf gives them. A question naming items matches only
 * asks on one of them (or on Agent asks); the picked choice, when it is one of an ask's own,
 * settles a tie.
 */
export function dialogMatch(question, answer, open) {
  const exact = open.filter(({ entry }) => {
    const asked = plainWords(question);
    return Boolean(asked) && plainWords(entry.text) === asked;
  });
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const refs = itemRefsIn(question);
  const alike = open.filter(({ entry, item }) => {
    const onItem = Boolean(item && !item.general);
    // Agent asks hold questions about no single item, so a number there is only a mention.
    if (refs.size > 0 && onItem && !refs.has(item.number)) return false;
    return asksAlike(entry.text, question, { sameItem: onItem && refs.has(item.number) });
  });
  if (alike.length <= 1) return alike[0] ?? null;
  const label = choiceLabel(answer);
  const picked = alike.filter(({ entry }) =>
    (entry.options ?? []).some((option) => option.trim().toLowerCase() === label),
  );
  return picked.length === 1 ? picked[0] : null;
}

// A question whose only answer is "yes, what I already said / what already happened".
const CONFIRM_ONLY = [
  /^\s*(?:can i |may i |shall i |should i )?mark\b[^?]*\b(?:done|finished|complete)\b/i,
  /^\s*(?:can i |may i |shall i |should i )?close\s+(?:#\d|it\b|this\b|them\b|out\b|all\b|the item)/i,
  /^\s*(?:is it |are they |is this )?(?:done|finished|complete)\s*\?/i,
  /^\s*(?:are the |are your |are all )?steps? (?:all )?(?:finished|done|complete)\b/i,
  /^\s*build it\s*\?/i,
  /^\s*confirm\b/i,
  /\b(?:mark|close)\s+#\d+\s+(?:as\s+)?(?:done|finished|complete)\s*\?\s*$/i,
  /\bpass it\s*\?\s*$/i,
  /\b(?:ok|okay|good) to (?:go|proceed|start|build|ship)\s*\?\s*$/i,
  /^\s*(?:shall i |should i )?(?:proceed|go ahead)\s*(?:as (?:you said|agreed|discussed|planned))?\s*\?/i,
];

const DONE_WORDS = /\b(?:mark|close)\b[^?]*\b(?:done|finished|complete)\b|^\s*close\s+#\d/i;

/** Whether a question only asks Rigo to confirm, not to choose. */
export const isConfirmOnly = (text) => CONFIRM_ONLY.some((pattern) => pattern.test(text ?? ""));

// How long a decision, or Rigo talking in the chat, covers a confirm-only question after it.
const DECIDED_COVERS_MS = 24 * 3600_000;
const SPOKE_COVERS_MS = 60 * 60_000;

/**
 * Why an agent's confirm-only question is refused, or null. Asking him to mark an item Done is
 * always refused (Done comes from the hub); any other is refused once a recent Decided, a pass or
 * his writing in this chat covers it. `item`: the item it is on (Agent asks for none).
 */
export function confirmAskGap(texts, { item = null, rigoSpokeAt = null, at, passed = false }) {
  const question = String(texts ?? "").trim();
  if (!isConfirmOnly(question)) return null;
  const ref = item && !item.general ? `#${item.number}` : "asks";
  const record = `Record it instead: items decided ${ref} "<what Rigo decided>" --source "<where he said it>".`;
  if (DONE_WORDS.test(question))
    return `Don't ask Rigo to mark an item Done or close it: Done comes from the hub (his pass on the card, or the release going live). If he said it in the chat, ${record.charAt(0).toLowerCase()}${record.slice(1)} Otherwise leave it: a passed item is finished work, not a question.`;
  const now = Date.parse(at);
  const decided = (item?.comments ?? []).some(
    (comment) => comment.kind === "decided" && now - Date.parse(comment.at) <= DECIDED_COVERS_MS,
  );
  const spoke = rigoSpokeAt ? now - Date.parse(rigoSpokeAt) <= SPOKE_COVERS_MS : false;
  if (!decided && !spoke && !passed) return null;
  const why = decided
    ? `${ref} already has a decision from Rigo`
    : passed
      ? `${ref} already passed`
      : "Rigo is talking in this chat";
  return `This only asks Rigo to confirm, and ${why}. What he said in the chat is the decision: never ask him to confirm it. ${record} If it is a real choice, ask it with what each answer does.`;
}

// How far back an answered or decided question still covers the same words from a reply.
const ANSWERED_COVERS_MS = 24 * 3600_000;
// A reply restating an ask filed or answered moments before shares only a few key words with it.
const NEARBY_MS = 30 * 60_000;
const NEARBY_SHARED = 3;

// Key words for the nearby check: numbers count ("Release 10", "279"), plurals fold ("sets").
const keyWords = (text) =>
  new Set(
    (
      String(text ?? "")
        .toLowerCase()
        .replace(/\(rec[^)]*\)/g, " ")
        .match(/[a-z0-9]+/g) ?? []
    )
      .filter((word) => /^\d+$/.test(word) || contentWords(word).size > 0)
      .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word)),
  );

const sharesKeyWords = (a, b) => {
  const x = keyWords(a);
  let shared = 0;
  for (const word of keyWords(b)) if (x.has(word)) shared += 1;
  return shared >= NEARBY_SHARED;
};

/**
 * Whether the end-of-turn backup should leave a reply question out: Rigo already answered it (on
 * his list or in the chat's pop-up, `chatAnswers`), a decision covers it, or it is filed already
 * in other words. `state`: the chat's Work Items.
 */
export function settledAlready(text, state, at) {
  const now = Date.parse(at);
  const recent = (when) => Boolean(when) && now - Date.parse(when) <= ANSWERED_COVERS_MS;
  const items = [...(state?.items ?? []), ...(state?.generalAsks ? [state.generalAsks] : [])];
  const refs = itemRefsIn(text);
  const near = (when) => Boolean(when) && Math.abs(now - Date.parse(when)) <= NEARBY_MS;
  for (const item of items) {
    const alike = (other, ...times) =>
      asksAlike(other, text, { sameItem: !item.general && refs.has(item.number) }) ||
      (times.some(near) && sharesKeyWords(other, text));
    for (const comment of item.comments ?? []) {
      if (comment.kind === "decided" && recent(comment.at) && alike(comment.text, comment.at))
        return true;
      if (comment.kind !== "question" || comment.fromChat) continue;
      const open = !comment.answer && !comment.withdrawnAt;
      if (
        (open || recent(comment.answer?.at)) &&
        alike(comment.text, comment.at, comment.answer?.at)
      )
        return true;
    }
    const raised = item.blocked;
    if (
      raised &&
      (!raised.answeredAt || recent(raised.answeredAt)) &&
      alike(raised.text, raised.at, raised.answeredAt)
    )
      return true;
  }
  if (
    (state?.chatAnswers ?? []).some(
      ({ question, at: when }) => recent(when) && asksAlike(question, text),
    )
  )
    return true;
  return (state?.chatAsks ?? []).some(
    (ask) => (!ask.answeredAt || recent(ask.answeredAt)) && asksAlike(ask.text, text),
  );
}
