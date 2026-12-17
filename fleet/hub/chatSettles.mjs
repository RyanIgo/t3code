// What Rigo settles in a chat itself, reported by the chat's machine (hub flag askSettles, 191):
// a pop-up he answered there, a chat he deleted, and a typed "approved". Pure; server.mjs checks
// who reports (chatTokens.mjs machineChatError).

import { chatAskKey, cardKey, blockKey, logEvent, recordHistory } from "./entryHistory.mjs";
import { nextReady } from "./nextRelease.mjs";
import { plainApproval, typedApprovalError } from "./whoMay.mjs";
import {
  changeItems,
  tellAgent,
  isReleaseAsk,
  openAsksOf,
  recordAnswer,
  isSkip,
  withAsks,
  withdrawAll,
} from "./workItems.mjs";

const MAX_SEEN = 50;

/** A question's words only: case, markdown, punctuation and spacing don't make it another one. */
export const plainWords = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}#]+/gu, " ")
    .trim();

/** Whether a filed entry asks exactly what the pop-up asked (its first line counts as the ask). */
const asksSame = (entry, question) => {
  const asked = plainWords(question);
  if (!asked) return false;
  return (
    plainWords(entry.text) === asked || plainWords(String(entry.text).split("\n")[0]) === asked
  );
};

const str = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/**
 * A machine's report as the hub reads it, or null when it isn't one. Its time is the earlier of
 * the machine's clock and the hub's less the message's age, so a fast clock can't make a message
 * look newer than the ask it would answer.
 */
export function readSpoke(body, nowMs) {
  const environmentId = str(body?.environmentId, 120);
  const threadId = str(body?.threadId, 300);
  const id = str(body?.id, 300);
  const said = Date.parse(str(body?.at, 40));
  const age = Number(body?.ageMs);
  if (!environmentId || !threadId || !id || Number.isNaN(said) || !(age >= 0)) return null;
  const at = new Date(Math.min(said, nowMs - age)).toISOString();
  const base = { environmentId, threadId, id: `${body.kind}:${id}`, at, kind: body.kind };
  // The text stays whole: a cut one could read as a plain approval.
  if (body.kind === "message")
    return typeof body.text === "string" ? { ...base, text: body.text } : null;
  if (body.kind !== "popup" || !Array.isArray(body.questions)) return null;
  const questions = body.questions
    .slice(0, 10)
    .map((entry) => ({ question: str(entry?.question, 4000), answer: str(entry?.answer, 1000) }))
    .filter((entry) => entry.question);
  return questions.length ? { ...base, questions } : null;
}

/** When the entry last said what it says now: an answer given before that was to other words. */
export const saidAt = (entry) =>
  [entry.at, entry.escalatedAt, entry.editedAt].filter(Boolean).toSorted().at(-1);

export const keyOf = ({ kind, entry }) =>
  kind === "q" ? cardKey(entry) : kind === "b" ? blockKey(entry) : chatAskKey(entry);

/** Whether this report was handled before (a machine retries), remembering it either way. */
export function seenBefore(state, id) {
  const seen = state.spokeSeen ?? [];
  if (seen.includes(id)) return true;
  state.spokeSeen = [...seen, id].slice(-MAX_SEEN);
  return false;
}

/**
 * A pop-up Rigo answered in the chat: each question with exactly one filed match is answered with
 * his words. Anything less clear closes nothing; the chat's asks read "may be settled" instead
 * (`popupAt`). Never runs an Allow ask and never answers a release or a held deploy.
 * Returns { state, closed: [keys] } or null when the report was handled before.
 */
export function popupAnswered(before, report, { at, by, id }) {
  const state = structuredClone(before);
  if (seenBefore(state, report.id)) return null;
  const closed = [];
  let unclear = false;
  for (const [index, { question, answer }] of report.questions.entries()) {
    if (!String(answer ?? "").trim() || isSkip(answer)) continue;
    const matches = openAsksOf(state).filter(
      (found) => saidAt(found.entry) <= report.at && asksSame(found.entry, question),
    );
    const [found] = matches;
    if (matches.length !== 1 || found.entry.pending || isReleaseAsk(found)) {
      unclear = true;
      continue;
    }
    closed.push(keyOf(found));
    recordAnswer(state, found, {
      id: `${id}-${index}`,
      by,
      at,
      answer,
      source: "his answer to the question pop-up in the chat",
      decision: true,
    });
  }
  if (unclear) state.popupAt = report.at;
  recordHistory(before, state, {}, { at, by });
  return { state, closed };
}

/** A chat its machine says was deleted: nobody is left to hear an answer, so its asks go. */
export function chatDeleted(before, { at, id }) {
  if (!before || openAsksOf(before).length === 0) return null;
  const state = structuredClone(before);
  const gone = withdrawAll(state, { at, id, by: "hub", why: "its chat was deleted" });
  if (gone === 0) return null;
  recordHistory(before, state, {}, { at, by: "hub" });
  return { state, gone };
}

const releaseWaits = (state) =>
  Boolean(nextReady(state)) || (state.batches ?? []).some((batch) => batch.status === "proposed");

/** The one choice that approves this ask, as its button sends it; null when there isn't just one. */
function approveChoice(entry) {
  const options = entry.options ?? [];
  if (options.length === 0) return "Approve";
  const yes = options.filter((label) => /^(approve|allow)\b/i.test(label));
  return yes.length === 1 ? yes[0] : null;
}

/**
 * Rigo typed a plain "approved" in the chat: the one approval open there is pressed for him, as his,
 * with the message id. Otherwise nothing is approved, and when approvals are open the agent is told
 * to point him to the button. `context`: what changeItems needs, its role "rigo".
 * Returns { state, approved: key | null, why } or null (not an approval, or handled before).
 */
export function approvalTyped(before, report, context) {
  if (!plainApproval(report.text) || !before) return null;
  const { at, by, id } = context;
  const state = structuredClone(before);
  // Remembered even when it approves nothing: a repeat must not land on a later, single approval.
  if (seenBefore(state, report.id)) return null;
  const open = openAsksOf(state);
  const approvals = open.filter(
    ({ entry, kind }) => entry.pending || (kind === "b" && entry.kind === "approval"),
  );
  const [found] = approvals;
  const choice = found ? approveChoice(found.entry) : null;
  const why = typedApprovalError({
    approvals: approvals.length,
    releases: open.filter(isReleaseAsk).length + (releaseWaits(state) ? 1 : 0),
    filedAt: found ? saidAt(found.entry) : null,
    typedAt: report.at,
    choice,
  });
  const refuse = (reason) => {
    if (approvals.length > 0)
      tellAgent(
        state,
        `Rigo typed "${report.text.trim()}" in this chat, and the hub approved nothing: ${reason}. Point him to the button on his Needs you list; don't take it as approved there.`,
        "next",
        { at, id },
      );
    return { state, approved: null, why: reason };
  };
  if (why) return refuse(why);
  const body =
    found.kind === "c"
      ? { op: "chat-ask-answer", chatAsk: found.entry.id, answer: choice }
      : { op: "block-answer", item: found.item.id, answer: choice };
  const result = changeItems(state, body, { ...context, role: "rigo" });
  if (result.error) return refuse(result.error);
  const typed = `typed in the chat (message ${report.id})`;
  const decided = withAsks(result.state)
    .flatMap((item) => item.comments)
    .find((comment) => comment.id === `${id}-d`);
  if (decided) decided.source = `"${report.text.trim()}" ${typed}`;
  const ask = (result.state.chatAsks ?? []).find((entry) => entry.id === found.entry.id);
  if (found.kind === "c" && ask) ask.typed = report.id;
  logEvent(result.state, found.item && findHolder(result.state, found.item.id), keyOf(found), {
    at,
    by,
    what: "approved",
    text: typed,
  });
  return {
    state: result.state,
    auditor: result.auditor ?? null,
    approved: keyOf(found),
    what: quote(found.entry.text),
    why: null,
  };
}

const quote = (text) =>
  String(text ?? "")
    .split("\n")[0]
    .slice(0, 120);
const findHolder = (state, id) => withAsks(state).find((item) => item.id === id) ?? null;
