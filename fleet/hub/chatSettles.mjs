// What Rigo settles in a chat itself, reported by the chat's machine (191):
// a pop-up he answered there, a chat he deleted, and a typed "approved" or "deploy". Pure;
// server.mjs checks who reports (chatTokens.mjs machineChatError) and makes the press.

import { recordActivity } from "./activity.mjs";
import { chatAskKey, cardKey, blockKey, logEvent, recordHistory } from "./entryHistory.mjs";
import { needsList } from "./needs.mjs";
import { nextKey, nextReady, olderKey, olderReleases, releaseOffer } from "./nextRelease.mjs";
import { dialogMatch } from "./settledInChat.mjs";
import { releasePutAway } from "./settledAsks.mjs";
import { typedApprovalError, typedDeployError, typedWord } from "./whoMay.mjs";
import {
  tellAgent,
  isReleaseAsk,
  openAsksOf,
  recordAnswer,
  isSkip,
  withAsks,
  withdrawAll,
} from "./workItems.mjs";

const MAX_SEEN = 50;
const MAX_ANSWERS = 30;
// A typed word is about what he sees now; one that took longer to get here may not be.
const TYPED_FRESH_MS = 60_000;
// How the message reached the agent, as its machine says; a queued one is never among these.
const SENT_NOW = new Set(["turn_start", "steer"]);

/** A question's words only: case, markdown, punctuation and spacing don't make it another one. */
export const plainWords = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[^\p{L}\p{N}#]+/gu, " ")
    .trim();

/** Whether a filed entry asks exactly what the pop-up asked: more text may say what he never saw. */
const asksSame = (entry, question) => {
  const asked = plainWords(question);
  return Boolean(asked) && plainWords(entry.text) === asked;
};

/** What only a press decides: an Allow ask, or anything raised that isn't a question. */
const isPressOnly = ({ entry, kind }) =>
  Boolean(entry.pending) || (kind === "b" && entry.kind !== "question");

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
    return typeof body.text === "string" ? { ...base, text: body.text, sentAs: body.sentAs } : null;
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
 * (`popupAt`). Never runs an Allow ask, and never answers an approval, a release or a held deploy.
 * Returns { state, closed: [keys] } or null when the report was handled before.
 */
export function popupAnswered(before, report, { at, by, id, reworded = false }) {
  const state = structuredClone(before);
  if (seenBefore(state, report.id)) return null;
  const closed = [];
  let unclear = false;
  for (const [index, { question, answer }] of report.questions.entries()) {
    if (!String(answer ?? "").trim() || isSkip(answer)) continue;
    // What he answered here, so the reply backup never files it again.
    if (reworded)
      state.chatAnswers = [
        ...(state.chatAnswers ?? []),
        { question: question.slice(0, 600), answer: answer.slice(0, 300), at: report.at },
      ].slice(-MAX_ANSWERS);
    const filed = openAsksOf(state).filter((found) => saidAt(found.entry) <= report.at);
    // The pop-up rarely repeats the item's words ("#n Artifacts button: …"), so with its
    // flag on a reworded copy on the item it names counts too.
    const matches = reworded
      ? [dialogMatch(question, answer, filed)].filter(Boolean)
      : filed.filter((found) => asksSame(found.entry, question));
    const [found] = matches;
    if (matches.length !== 1 || isPressOnly(found) || isReleaseAsk(found)) {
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

/** The releases he could press Deploy on in this chat now, each with that press. */
function openReleases(state) {
  const next = nextReady(state);
  const older = olderReleases(state);
  return [
    ...(next
      ? [
          {
            number: next.number,
            body: { release: next.number, items: next.items },
            snoozedUntil: state.nextRelease?.snoozedUntil,
            away: releasePutAway(state, nextKey(next.number), next),
          },
        ]
      : []),
    ...older.map((batch) => ({
      number: batch.number,
      body: { release: batch.number, items: batch.items },
      snoozedUntil: batch.snoozedUntil,
      away:
        releasePutAway(state, olderKey(batch.id), batch) || releasePutAway(state, batch.id, batch),
    })),
  ];
}

/** The one choice that approves this ask, as its button sends it; null when there isn't just one. */
function approveChoice(entry) {
  const options = entry.options ?? [];
  if (options.length === 0) return "Approve";
  const yes = options.filter((label) => /^(approve|allow)\b/i.test(label));
  return yes.length === 1 ? yes[0] : null;
}

/** What shows on his list from this chat right now, by entry id. */
const listedNow = (threadId, state, at) =>
  new Set(
    needsList({ [threadId]: state }, new Map(), Date.parse(at), new Map(), [], {
      clean: true,
      rules: true,
    }).needs.map((need) => need.id),
  );

/** Whether an approval or a deploy here was settled since he typed: he may have meant that one. */
const settledSince = (state, typedAt) =>
  (state.items ?? []).some(
    ({ blocked }) => blocked?.kind === "approval" && (blocked.answeredAt ?? "") >= typedAt,
  ) ||
  (state.chatAsks ?? []).some((ask) => ask.pending && (ask.answeredAt ?? "") >= typedAt) ||
  [state, ...withAsks(state)].some((holder) =>
    (holder.entryLog ?? []).some(
      (event) =>
        /^[bc]-/.test(event.key) &&
        event.at >= typedAt &&
        !/^(raised|edited|snoozed)$/.test(event.what),
    ),
  ) ||
  (state.deploys ?? []).some((deploy) => (deploy.requestedAt ?? "") >= typedAt);

/**
 * Rigo typed only "approved" or "deploy" in the chat. Returns null when he didn't (or it was
 * handled before), else { state, press } with the body his button would send, or { state, why }
 * when it presses nothing. `press.body` goes through the same write as the button.
 */
export function typedPress(before, report, { threadId, at }) {
  const word = typedWord(report.text);
  if (!word || !before || !SENT_NOW.has(report.sentAs)) return null;
  const state = structuredClone(before);
  // Remembered even when it presses nothing: a repeat must not land on a later, single ask.
  if (seenBefore(state, report.id)) return null;
  const open = openAsksOf(state);
  const releases = openReleases(state);
  const late =
    Date.parse(at) - Date.parse(report.at) > TYPED_FRESH_MS
      ? "it took over a minute to reach the hub, so the list may have changed since"
      : settledSince(before, report.at)
        ? "something here was settled after he typed it, so it isn't clear which he meant"
        : null;
  const holds = open.filter(isReleaseAsk).length;
  if (word === "deploy") {
    const [release] = releases;
    const offer = releaseOffer(state);
    const known = state.releaseOffered?.offer === offer;
    const why = typedDeployError({
      late,
      releases: releases.length,
      holds,
      hidden: Boolean(release?.away) || (release?.snoozedUntil ?? "") > report.at,
      setAt: known ? state.releaseOffered.at : null,
      typedAt: report.at,
    });
    // A release from before the hub kept this is known from now on, so typing it again can count.
    if (!known && offer) state.releaseOffered = { at, offer };
    if (why) return { state, why, waits: releases.length + holds > 0 };
    const body = { op: "deploy-request", urgency: "now", ...release.body };
    return { state, press: { body, what: `Deploy on Release ${release.number}` } };
  }
  const approvals = open.filter(
    ({ entry, kind }) => entry.pending || (kind === "b" && entry.kind === "approval"),
  );
  const [found] = approvals;
  const choice = found ? approveChoice(found.entry) : null;
  const entryId = found && (found.kind === "c" ? `chat-${found.entry.id}` : String(found.item.id));
  const why = typedApprovalError({
    late,
    listed: Boolean(found) && listedNow(threadId, state, at).has(`${threadId}:${entryId}`),
    approvals: approvals.length,
    releases: holds + releases.length,
    filedAt: found ? saidAt(found.entry) : null,
    typedAt: report.at,
    choice,
  });
  if (why) return { state, why, waits: approvals.length > 0 };
  const body =
    found.kind === "c"
      ? { op: "chat-ask-answer", chatAsk: found.entry.id, answer: choice }
      : { op: "block-answer", item: found.item.id, answer: choice };
  const quoted = String(found.entry.text ?? "")
    .split("\n")[0]
    .slice(0, 90);
  return { state, press: { body, what: `${choice} on "${quoted}"`, key: keyOf(found) } };
}

/** It pressed nothing though something waits: the agent points him to the button (in place). */
export function typedRefused(state, report, why, { at, id }) {
  tellAgent(
    state,
    `Rigo typed "${report.text.trim()}" in this chat, and the hub pressed nothing: ${why}. Point him to the button on his Needs you list; don't take it as approved or deployed.`,
    "next",
    { at, id: `${id}-typed` },
  );
}

/** After the press went through: says on each record that he typed it, and in which message. */
export function typedRecorded(state, report, press, { at, by, id }) {
  const typed = `typed in the chat (message ${report.id})`;
  for (const item of withAsks(state)) {
    const decided = item.comments.find((comment) => comment.id === `${id}-d`);
    if (decided) decided.source = `"${report.text.trim()}" ${typed}`;
    if (press.key && item.entryLog?.some((event) => event.key === press.key && event.at === at))
      logEvent(state, item, press.key, { at, by, what: "approved", text: typed });
  }
  for (const entry of state.chatAsks ?? [])
    if (entry.id === press.body.chatAsk) entry.typed = report.id;
  const deploy = (state.deploys ?? []).find((entry) => entry.id === id);
  if (deploy) deploy.typed = report.id;
  recordActivity(state, {
    at,
    op: "typed-press",
    item: null,
    by,
    actor: null,
    what: `pressed ${press.what}, ${typed}`,
  });
}
