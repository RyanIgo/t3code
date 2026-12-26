// Rigo's own answer on the hub that passes or closes an item counts like his pass on a card.
// Before, "Pass" or "Close all four" landed only as a Decided line, so items he had settled sat
// at Test or Waiting for days with a "Mark Done" line no agent could act on. Pure parts here; the
// hub closes the items in workItems.mjs.

import { choiceLabel, itemRefsIn } from "./settledInChat.mjs";

// A question that asks to close or mark items done ("Mark #14 done?", "Close #4, #8 and #11?").
const CLOSE_ASK = /\b(?:mark|close)\b[^?]*\b(?:done|finished|complete)\b|^\s*close\s+#\d/i;
const YES = /^(?:yes|done|close|closed|pass|passed)\b/;
const NOT = /\b(?:not|no|keep|don'?t|later|hold|fail\w*|reopen)\b/;

const offersPass = (question) =>
  [...(question.options ?? []), ...(question.choices ?? []).map((choice) => choice?.label)].some(
    (label) => choiceLabel(label) === "pass",
  );

/**
 * How Rigo's answer to `question` closes items: "pass" (he picked Pass on a pass-or-fail
 * question), "close" (he said yes to closing them), or null. Only an answer he gave on the hub
 * counts: never an agent's, nor one an agent relayed from a chat (`via`).
 */
export function answerCloses(question) {
  const answer = question?.answer;
  if (!answer || answer.by === "agent" || answer.by === "hub" || answer.via) return null;
  const label = choiceLabel(answer.text);
  if (!label || NOT.test(label)) return null;
  if ((label === "pass" || label === "passed") && offersPass(question)) return "pass";
  if (CLOSE_ASK.test(question.text ?? "") && YES.test(label)) return "close";
  return null;
}

/**
 * The item numbers his answer closes: the item the question is on, or the items it names
 * (on Agent asks, or "Close #4 and #8?" on one of them). Only numbers this chat has.
 */
export function closeTargets(question, item, numbers) {
  const known = new Set(numbers);
  const own = item && !item.general ? item.number : null;
  const refs = [...itemRefsIn(question?.text)].filter((n) => known.has(n));
  if (answerCloses(question) === "pass") return own !== null ? [own] : refs;
  return refs.length > 0 ? refs : own !== null ? [own] : [];
}
