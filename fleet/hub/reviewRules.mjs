// A review card asks Rigo for judgment (how a screen looks, reads and fits), never whether a
// button works: agents prove that first with an end-to-end proof and its pictures.

const MAX_JUDGE = 200;

// A step that scripts clicks: an action verb up front, or "X → Y appears".
const CLICK_STEP =
  /^(press|click|tap|select|choose|pick|type|enter|fill|drag|scroll|toggle|switch|turn|hit|hover|park|restore|undo|delete|remove|add|save|submit|send|close|expand|collapse|sign)\b/i;
const OUTCOME_STEP = /→|->|\b(appears|disappears|comes back|brings (it )?back|goes away|turns)\b/i;
const OPEN_STEP = /^(open|go to|visit|navigate)\b/i;

/** A card's step lines (its text after the title line), without their numbers. */
export const cardSteps = (text) =>
  String(text ?? "")
    .split("\n")
    .slice(1)
    .map((line) => line.replace(/^\s*(\d+[.)]|[-*•])\s*/, "").trim())
    .filter(Boolean);

/** Whether the item carries an end-to-end proof with at least one picture. */
export const hasPictureProof = (item) =>
  (item?.comments ?? []).some(
    (c) => c.kind === "proof" && c.level === "e2e" && (c.images?.length ?? 0) > 0,
  );

const stems = (text) =>
  new Set(
    (
      String(text ?? "")
        .toLowerCase()
        .match(/[a-z0-9]+/g) ?? []
    )
      .filter((word) => word.length >= 4)
      .map((word) => word.slice(0, 5)),
  );

/** Whether a card's words share nothing with its item's title (a check about something else). */
export function offTopic(title, said) {
  const named = stems(title);
  if (named.size === 0) return false;
  const card = stems(said);
  return ![...named].some((stem) => card.has(stem));
}

/**
 * Why a review card can't go to Rigo as written, or null. `judge` is the one sentence that leads
 * it: what he is judging.
 */
export function reviewGap(item, { text, judge }) {
  if (!hasPictureProof(item))
    return `Prove it works first: record an end-to-end proof with its pictures (items proof ${item.number ?? item.id} e2e "<the flow you walked>" --image <file>). Rigo's review is for judgment, not for finding out if it works.`;
  const sentence = String(judge ?? "").trim();
  if (!sentence)
    return 'Lead the card with what Rigo is judging, one sentence: --judge "<e.g. Whether the restored county reads clearly in the list>".';
  if (/^-{1,2}[a-z]/i.test(sentence))
    return `--judge got the option name "${sentence.split(/\s/)[0]}" instead of a sentence: --judge "<what Rigo is judging>".`;
  if (sentence.length > MAX_JUDGE || /[.!?]\s+\S/.test(sentence))
    return `--judge is one short sentence (at most ${MAX_JUDGE} characters).`;
  const steps = cardSteps(text);
  const clauses = [String(text ?? "").split("\n")[0], ...steps].flatMap((line) =>
    line
      .split(/[,;]\s*|\s+(?:then|and then)\s+/i)
      .map((part) => part.trim().replace(/^(?:and\s+)?(?:then\s+)?/i, "")),
  );
  const clicks = clauses.filter((part) => CLICK_STEP.test(part) || OUTCOME_STEP.test(part));
  if (clicks.length)
    return `A review asks for judgment, not clicks: "${clicks[0].slice(0, 80)}" is a click-check your end-to-end proof covers. Keep one "Open …" line, then what to look at ("Look at how … reads", "Does … fit …").`;
  if (clauses.filter((part) => OPEN_STEP.test(part)).length > 1)
    return 'One "Open …" line is enough: the card links the screen, so the rest is what to look at.';
  if (offTopic(item.title, `${sentence} ${text}`))
    return `This card shares nothing with its item "${item.title}": check it's on the right item, or say in --judge how it serves that item.`;
  return null;
}
