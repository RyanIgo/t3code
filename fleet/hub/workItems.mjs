// Work Items: a chat's bugs, fixes and features, each with its own comments; beside the Page.
// Stored as doc.workItems[threadId]. Pure (state, op, context) -> result, so the hub previews
// a change before saving it.
import { agentPassed, disputedAfterCut, standingCheck } from "./agentCheck.mjs";
import { cardContext } from "./cardContext.mjs";
import { contextGap, needsContext, whereItSits, withWhere } from "./askContext.mjs";
import { milestoneOf } from "./charters.mjs";
import {
  approveForDeploy,
  bindBatch,
  changeBatches,
  checkPassed,
  passedWaiting,
  deployGate,
  finishBatch,
  handedBatch,
} from "./releaseBatches.mjs";
import {
  hasMergeNote,
  mergeHelperFor,
  noteMerge,
  helperPart,
  mergeNoteSha,
  mergeNoteText,
  noteSharedHelper,
  progressMerge,
  verdictBuildError,
} from "./handoffs.mjs";
import {
  deployNextOn,
  followUpsFrom,
  namedBatch,
  nextNumber,
  queuedDeploy,
  releaseOfDeploy,
  startQueued,
  supersededBy,
  supersedeStale,
} from "./deployPick.mjs";
import {
  brokenItems,
  changeNext,
  autoReady,
  checkPress,
  endBrokenPresses,
  nextKey,
  nextReady,
  nextRelease,
  olderKey,
  releaseOffer,
  releaseWords,
  takeNext,
} from "./nextRelease.mjs";
import {
  entryFields,
  INFO_TYPE,
  isSkipChoice,
  needFields,
  sameQuestion,
  splitChoice,
} from "./needTypes.mjs";
import { FEEDBACK_KINDS, findEntry, logEvent, recordHistory } from "./entryHistory.mjs";
import { putReleaseAway, stepsOf, unlinkedStepGap } from "./settledAsks.mjs";
import { isAskWrite, plainAskGap } from "./plainAsks.mjs";
import { confirmAskGap, settledAlready } from "./settledInChat.mjs";
import { answerCloses, closeTargets } from "./answerCloses.mjs";
import { reviewGap } from "./reviewRules.mjs";
import { checkOp } from "./whoMay.mjs";
import { cardCheck, isLoopback } from "./cardRules.mjs";
import { allowFields, linkGap, namedLinks, prAskGap } from "./allowAsk.mjs";
import { ambiguousQuestion, shortQuestionId } from "./questionIds.mjs";

export const ITEM_TYPES = ["bug", "fix", "feature"];
/**
 * #91 (Rigo, 2026-12-10): what passes an item. `ui` gets Rigo's test card (as before); `plumbing`
 * (guards, wakes, rules, hub logic) passes by the dev thread's recorded check, which the auditor
 * looks at afterwards (agentCheck.mjs). Items without one (older items) are `ui`.
 */
export const ITEM_KINDS = ["ui", "plumbing"];
export const kindOf = (item) => (item?.kind === "plumbing" ? "plumbing" : "ui");
/** #91: passed by the auditor's confirmation of the agent check, and not reopened since. */
export const auditConfirmed = (item) =>
  kindOf(item) === "plumbing" &&
  item?.check?.audit?.outcome === "confirmed" &&
  !item.check.reopenedAt &&
  item.status === "done";
export const ITEM_STATUSES = ["added", "sorted", "agent", "test", "waiting", "parked", "done"];
// #7: an item on hold. Waiting names who or what it waits on; Parked says when to pick it up. Both
// carry a one-line reason (item.hold) and fold away from Now, Needs you and Ready to test.
export const HOLD_STATUSES = ["waiting", "parked"];
const isHeld = (item) => HOLD_STATUSES.includes(item.status);
// Whose move an item is (#7), derived: Rigo's (a check to test, a question, something raised),
// the agent's (working, or at Test with nothing left for Rigo), someone else's, parked, new, done.
export const ITEM_MOVES = ["you", "agent", "waiting", "parked", "new", "done"];
// Release stages of an item's code flag (the flag itself lives in the code and changes with a
// deploy): Dev builds only, then live for the hub owner only, then everyone.
export const FLAG_STAGES = ["dev", "me", "everyone"];
// How the chat's agent works the list: hands-on (itself, in the chat), realtime (background
// helpers, told right away) or later (saved; nothing is sent until Rigo hands it over, or the
// daily pickup at `laterTime` does).
export const WORK_MODES = ["handson", "realtime", "later"];
const OLD_MODES = { interactive: "handson", async: "realtime", queue: "later" };
export const DEFAULT_LATER_TIME = "19:00";
// Where the agent is with an item, between picking it up and handing it back as test cards.
export const PROGRESS_STAGES = ["planned", "helper", "building", "merged"];
// What the agent (or its helper) raises to Rigo when it can't go on alone.
// "issue" (#27) is awareness: something wrong or in conflict that Rigo should know about.
export const BLOCK_KINDS = ["stuck", "approval", "question", "issue"];
// Where Rigo can act on what was raised (#2, phone Now): an agent may say; otherwise it is derived
// (approvals and questions from the phone, being stuck or an issue at a computer).
export const BLOCK_WHERE = ["phone", "computer"];
const LATER_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** #8: how a message from the phone lands: after what the agent is on, or right away. */
export const TELL_MODES = ["next", "now"];
// One cap for every wake queued on a chat (phone messages, audits, batch decisions,
// deploys, helper wakes), so no writer trims another's wakes with a smaller one.
export const MAX_PHONE_WAKES = 20;

/** A wake nobody collected in this long is never delivered. */
export const WAKE_KEEP_MS = 24 * 60 * 60_000;

/**
 * Queues one wake on the chat's list for its machine to collect, kept to MAX_PHONE_WAKES. Expired
 * ones go first, so none takes a live one's place; `kept` ones neither count nor get trimmed.
 */
export function queueWake(state, wake) {
  const expired = (entry) => Date.parse(wake.at) - Date.parse(entry.at) >= WAKE_KEEP_MS;
  const list = [...(state.phoneWakes ?? []).filter((entry) => !expired(entry)), wake];
  let over = list.filter((entry) => !entry.kept).length - MAX_PHONE_WAKES;
  state.phoneWakes = list.filter((entry) => entry.kept || over-- <= 0);
}

/** The wakes waiting when a chat's work moves, marked so no later wake pushes them out. */
export const keepWakes = (wakes) => (wakes ?? []).map((wake) => ({ ...wake, kept: true }));

/**
 * Wakes sent on to another chat, under ids of their own: the first chat's machine may still be
 * acknowledging one it just collected, and that must not remove the other chat's copy.
 */
export const sendOn = (wakes, at) =>
  (wakes ?? []).map((wake) => ({ ...wake, id: `${wake.id}~${at}` }));
export const modeOf = (mode) => (WORK_MODES.includes(mode) ? mode : (OLD_MODES[mode] ?? "handson"));
// Chat types that work the list with helpers (the repo page's roster types and Support,
// as the web's chatRoleOf reads them); Project, Monitoring, plain and ticket chats are not.
const TYPED_ROLES = ["frontend", "developer", "maintenance", "support"];
/**
 * The mode a chat works in, from its stored mode and its type (`work[threadId].role`). A
 * typed chat stored as Hands-on reads as Realtime; Later (paused) and untyped chats keep theirs.
 * Read, never written back.
 */
export function chatMode(mode, role) {
  const stored = modeOf(mode);
  return stored === "handson" && TYPED_ROLES.includes(role) ? "realtime" : stored;
}
const MAX_CHANGES = 8;
const FLAG_NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;

// What each side may post in an item's comments. Rigo's input is raw data (notes, shots, voice,
// pass/fail, answers); the agent answers only with checks to test, questions with choices, and
// its reading of the review.
const HUMAN_KINDS = ["note", "shot", "voice"];
/** The types Rigo gives a reply; how each reads in the message to the agent. */
export const REPLY_TYPES = ["answer", "feedback", "other"];
const REPLY_RELAY = {
  answer: "answer",
  feedback: "feedback (how you work: keep it as a standing note)",
};
const AGENT_KINDS = ["test", "question", "interpretation", "note", "review"];
// what an agent proved on an item, by rung of the testing ladder: code tests it ran, an
// end-to-end run on the preview (with pictures), or its check once the release is live.
export const PROOF_LEVELS = ["code", "e2e", "live"];
// what a review card asks Rigo to mark (it waits in the review queue, not Needs you).
export const REVIEW_KINDS = ["mockup", "sheet"];

const MAX = {
  title: 200,
  text: 4000,
  field: 1000,
  images: 12,
  options: 6,
  option: 120,
  items: 500,
};

const clip = (value, max) =>
  String(value ?? "")
    .trim()
    .slice(0, max);
const optional = (value, max) => {
  const text = clip(value, max);
  return text === "" ? null : text;
};
const IMAGE_ID = /^[a-f0-9]{24}\.(png|jpg|gif|webp)$/;
const images = (list) =>
  Array.isArray(list)
    ? [...new Set(list.map(String).filter((id) => IMAGE_ID.test(id)))].slice(0, MAX.images)
    : [];
const isAgent = (by) => by === "agent";

// Every test card names the build it checks and the preview it runs on. Production hosts:
// the live hub (`t3-hub`, any domain) plus the apps' live hosts the server passes in. A link to
// a public host counts as production too, unless a repo named it a test site; previews
// run on localhost or the tailnet.
export const DEFAULT_PRODUCTION_HOSTS = ["t3-hub"];
const BUILD = /^[0-9a-f]{7,40}$/i;
const TAILNET_V4 = /^(?:100)\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/;

/** Whether a test card's link points at production rather than a preview. */
export function isProductionUrl(raw, productionHosts = [], testHosts = []) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const named = [...DEFAULT_PRODUCTION_HOSTS, ...productionHosts].map((h) => h.toLowerCase());
  if (named.some((name) => host === name || host.startsWith(`${name}.`))) return true;
  if (testHosts.some((name) => host === name.toLowerCase())) return false;
  if (isLoopback(host)) return false;
  if (host.endsWith(".ts.net")) return false;
  const v4 = TAILNET_V4.exec(host);
  if (v4 && Number(v4[1]) >= 64 && Number(v4[1]) <= 127) return false;
  if (/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host)) return false;
  return true;
}

/** Whether the item went out in a release batch whose deploy finished. */
const deployedItem = (state, item) =>
  (state.batches ?? []).some(
    (batch) => batch.status === "used" && (batch.items ?? []).includes(item.number),
  );

/**
 * A test card's build (commit) and preview link, or the error saying what's missing. `previous`
 * is the card being replaced (its values stand unless the body changes them).
 */
function testTarget(state, item, body, previous, productionHosts, testHosts) {
  const build = "build" in body ? clip(body.build, 40) : (previous?.build ?? "");
  const preview = "preview" in body ? clip(body.preview, MAX.field) : (previous?.preview ?? "");
  const missing = [];
  if (!build) missing.push("the build it checks (--build <commit sha>)");
  if (!preview) missing.push("the preview it runs on (--preview <url>)");
  if (missing.length > 0) return { error: `A test card needs ${missing.join(" and ")}.` };
  if (!BUILD.test(build))
    return { error: `--build is a commit sha (7 to 40 hex characters), not "${build}".` };
  let url;
  try {
    url = new URL(preview);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:"))
    return { error: `--preview is a link (http:// or https://), not "${preview}".` };
  if (isProductionUrl(preview, productionHosts, testHosts) && !deployedItem(state, item))
    return {
      error: `${url.host} is production, and #${item.number} isn't in a deployed release batch. Point the card at the preview (the dev branch's test build) instead.`,
    };
  return { build: build.toLowerCase(), preview };
}

/** Puts a card's check fields on it (cardRules.mjs), dropping what an earlier version had. */
function setCardCheck(card, { check, unchecked, screen }) {
  for (const [key, value] of Object.entries({ check, unchecked, screen }))
    if (value) card[key] = value;
    else delete card[key];
}

/** A card on the live app is post-release; one moved back to a preview no longer is. */
function setPostRelease(card, productionHosts, testHosts) {
  if (isProductionUrl(card.preview, productionHosts, testHosts)) card.type = "post-release";
  else if (card.type === "post-release") delete card.type;
}

export function emptyItems() {
  return {
    nextNumber: 1,
    items: [],
    version: 0,
    humanVersion: 0,
    agentSeen: 0,
    mode: "handson",
    laterTime: DEFAULT_LATER_TIME,
    lastPickupAt: null,
  };
}

function findItem(state, ref) {
  const key = String(ref ?? "").replace(/^#/, "");
  // #90: "asks" names the chat's pinned Agent asks entry (questions not about one item).
  if (key === ASKS_REF) return state.generalAsks ?? null;
  return state.items.find((item) => item.id === key || String(item.number) === key) ?? null;
}

// Agent asks (#90): one pinned entry per chat for questions not about one item. Kept apart from
// `items` (never numbered, flagged, batched or counted) but shaped like one, so the item ops answer,
// skip, escalate and withdraw its questions, and Rigo's answers become Decided entries (#75).
export const ASKS_REF = "asks";
export const ASKS_TITLE = "Agent asks";
/** What Rigo's screens call one of its questions; agents keep the entry's own name. */
export const GENERAL_QUESTION = "General question";
/** The ops that work on the Agent asks entry; the rest are for real items. */
const ASKS_OPS = new Set([
  "comment",
  "answer",
  "escalate",
  "decided",
  "question-snooze",
  "withdraw-question",
  "not-phone",
  "seen",
]);
/** The chat's items plus its Agent asks entry (when it has one), for the loops that cover both. */
export const withAsks = (state) =>
  state?.generalAsks ? [...(state.items ?? []), state.generalAsks] : (state?.items ?? []);

function newAsksEntry(at, by) {
  return {
    id: ASKS_REF,
    number: 0,
    general: true,
    type: "feature",
    title: ASKS_TITLE,
    details: null,
    area: null,
    link: null,
    right: null,
    images: [],
    urgent: false,
    flagged: false,
    status: "agent",
    createdAt: at,
    createdBy: by,
    updatedAt: at,
    updatedBy: by,
    comments: [],
  };
}

/**
 * `ask-general`: `text` + two or more `options` (`items ask-general`), or plain `questions` from
 * the end-of-turn check (`fromChat`). A helper's goes to its dev thread first (#74); an open
 * question with the same words isn't filed twice.
 */
function askGeneral(state, body, { at, by, id, actor, helper, checklist = {} }) {
  if (!isAgent(by)) return { error: "Only an agent files a question on Agent asks." };
  const fromChat = body.fromChat === true;
  if (!fromChat && body.type === INFO_TYPE)
    return {
      error:
        'A status with nothing to decide goes on its item\'s History (items note <#n> "…"), not on Agent asks.',
    };
  // Entry rules: an agent's question says what each choice does, its pick and what it changes.
  const ruled = !fromChat ? entryFields(body) : null;
  if (ruled?.error) return { error: ruled.error };
  // An agent's question says its type; one lifted from its chat reply is a question.
  const typed = needFields(fromChat ? { ...body, type: "question" } : body, { item: false });
  if (typed.error) return { error: typed.error };
  const asked = Array.isArray(body.questions)
    ? body.questions.map((text) => ({ text, options: [] }))
    : [{ text: body.text, options: ruled?.options ?? body.options }];
  const questions = [];
  for (const entry of asked) {
    const text = clip(entry.text, MAX.text);
    if (!text) {
      if (fromChat) continue;
      return { error: "A question needs text." };
    }
    const options = Array.isArray(entry.options)
      ? entry.options
          .map((o) => clip(o, MAX.option))
          .filter(Boolean)
          .slice(0, MAX.options)
      : [];
    if (!fromChat && options.length < 2) return { error: "A question needs at least two options." };
    questions.push({ text, options });
  }
  if (questions.length === 0) return { error: "No question to file." };
  state.generalAsks ??= newAsksEntry(at, by);
  const asks = state.generalAsks;
  const open = new Set(
    asks.comments
      .filter((c) => c.kind === "question" && !c.answer && !c.withdrawnAt)
      .map((c) => c.text),
  );
  const added = [];
  for (const [index, question] of questions.entries()) {
    if (open.has(question.text)) continue;
    // What the end-of-turn check lifts from a reply is often a filed question in other words.
    if (fromChat && openAsksOf(state).some((ask) => sameQuestion(ask.entry.text, question.text)))
      continue;
    // Nor one Rigo already answered or decided.
    if (fromChat && settledAlready(question.text, state, at)) continue;
    open.add(question.text);
    const comment = {
      id: questions.length > 1 ? `${id}-${index}` : id,
      kind: "question",
      by,
      at,
      text: question.text,
      images: [],
      options: question.options,
      answer: null,
      ...typed,
      ...(ruled ? { choices: ruled.choices, rec: ruled.rec, changes: ruled.changes } : {}),
      ...(fromChat ? {} : { ...cardContext(body), ...checklist }),
    };
    if (fromChat) comment.fromChat = true;
    // #74: a helper's question goes to its dev thread first.
    if (helper) comment.routed = actor;
    asks.comments.push(comment);
    added.push(comment);
  }
  if (added.length > 0)
    touch(state, asks, at, by, `question: ${added.map((c) => relayText(c.text)).join("; ")}`);
  return { state, item: asks, comment: added[0] ?? null, added };
}

/** The latest result of each test card in an item: Map<commentId, "pass" | "fail">. */
export function testResults(item) {
  const results = new Map();
  for (const comment of item.comments) {
    // A withdrawn card is history, not a check: it doesn't count either way.
    if (comment.kind === "test" && !comment.withdrawnAt && !results.has(comment.id))
      results.set(comment.id, null);
    if (comment.kind === "result" && results.has(comment.testId))
      results.set(comment.testId, comment.outcome);
  }
  return results;
}

/** Open questions: question cards nobody has answered. */
/** A test card by id, or by a unique prefix of at least 4 characters. */
function findTest(item, ref) {
  const key = String(ref ?? "").trim();
  const tests = item.comments.filter((c) => c.kind === "test");
  const exact = tests.find((c) => c.id === key);
  if (exact) return { test: exact };
  const matches = key.length >= 4 ? tests.filter((c) => c.id.startsWith(key)) : [];
  if (matches.length === 1) return { test: matches[0] };
  return {
    error:
      matches.length > 1
        ? `More than one check starts with ${key}.`
        : "No such check on this item.",
  };
}

/**
 * A question card by id, or by a unique prefix of at least 4 characters; an ambiguous prefix
 * names each question it matches.
 */
function findQuestion(item, ref) {
  const key = String(ref ?? "").trim();
  const questions = item.comments.filter((c) => c.kind === "question");
  const exact = questions.find((c) => c.id === key);
  if (exact) return { question: exact };
  const matches = key.length >= 4 ? questions.filter((c) => c.id.startsWith(key)) : [];
  if (matches.length === 1) return { question: matches[0] };
  return {
    error: matches.length > 1 ? ambiguousQuestion(key, matches) : "No such question on this item.",
  };
}

/** #75: a Decided entry: what Rigo decided, and where he said it (null when unsaid). */
const decidedEntry = ({ id, by, at, text, source = null }) => ({
  id,
  kind: "decided",
  by,
  at,
  text,
  source: source || null,
  images: [],
});

/** Whether Rigo has passed or failed this card. */
const hasResult = (item, test) =>
  item.comments.some((c) => c.kind === "result" && c.testId === test.id);

// Rigo's "Back to agent" parks what was waiting on him then: untested checks and open questions
// posted before it no longer count as his, until the agent posts something new.
// An escalated helper question (#74) reaches Rigo when the dev thread escalates it.
const afterHandBack = (item, comment) =>
  (comment.escalatedAt ?? comment.at) > (item.handedBackAt ?? "");

/**
 * #74: a helper's question (a question card, or a block of kind question) goes to its dev thread
 * first. It stays off Rigo's Needs you until the dev thread escalates it (`items escalate`).
 */
export const withDevThread = (entry) => Boolean(entry?.routed && !entry.escalatedAt);

/** Whether what was raised on the item is open and Rigo's to see (not with the dev thread). */
export const raisedToRigo = (item) =>
  Boolean(item?.blocked && !item.blocked.answeredAt && !withDevThread(item.blocked));

// #74: a helper never asks for an approval to deploy or release; the dev thread runs releases.
const DEPLOY_WORDS =
  /\b(deploy\w*|releas\w*|ship\w*|production|prod|go[- ]live|rollout|roll out|install\w*)\b/i;

// Reads like one anywhere in what he is shown. Wider than the rule on helpers: too many matches
// here only leave the press to his button.
const RELEASE_WORDS = /\b(live|publish\w*|launch\w*|merg\w* (in)?to (main|master))\b/i;

const openQuestionCards = (item) =>
  item.comments.filter(
    (c) =>
      c.kind === "question" &&
      !c.answer &&
      !c.withdrawnAt &&
      !withDevThread(c) &&
      afterHandBack(item, c),
  );
const openQuestions = (item) => openQuestionCards(item).length;

/** Every ask of this chat open on Rigo's list: { entry, item (null: a chat ask), kind: q|b|c }. */
export function openAsksOf(state) {
  const found = [];
  for (const item of withAsks(state)) {
    for (const entry of openQuestionCards(item)) found.push({ entry, item, kind: "q" });
    if (raisedToRigo(item)) found.push({ entry: item.blocked, item, kind: "b" });
  }
  for (const entry of openChatAsks(state)) found.push({ entry, item: null, kind: "c" });
  return found;
}

const isHold = (entry) =>
  Boolean(entry.deployHold) || /^Go-ahead to deploy:/.test(entry.text ?? "");

/** An approval that reads like a deploy or a release: only his press on the hub counts for it. */
export function isReleaseAsk({ entry, kind }) {
  if (isHold(entry)) return true;
  if (entry.pending) return /^(deploy|release)-/.test(entry.pending.body?.op ?? "");
  if (kind !== "b" || entry.kind !== "approval") return false;
  const { text, changes, why, rec, options = [], choices = [] } = entry;
  const says = [text, changes, why, rec, ...options, ...choices.flatMap((c) => [c.label, c.does])];
  return says.some((said) => DEPLOY_WORDS.test(said ?? "") || RELEASE_WORDS.test(said ?? ""));
}

/**
 * Closes one open ask with what Rigo already said elsewhere. The agent heard it there, so this
 * wakes nobody. `decision`: also write the Decided entry (the caller has none of its own).
 */
export function recordAnswer(
  state,
  { entry, item, kind },
  { id, by, at, answer, source, decision },
) {
  const text = clip(answer, MAX.field);
  if (kind === "q") entry.answer = { text, by, at, via: source };
  else if (kind === "b") item.blocked = { ...entry, answeredAt: at, answer: text };
  else Object.assign(entry, { answeredAt: at, answer: text });
  if (decision && item)
    item.comments.push(
      decidedEntry({ id: `${id}-d`, by, at, text: `${firstLine(entry.text)} → ${text}`, source }),
    );
  if (item) settleStatus(item);
  touch(state, item, at, "agent");
}

/**
 * Takes every open ask of this chat off Rigo's list, saying why on each item's History; the items
 * stay, and so does a stopped deploy. Returns how many went.
 */
export function withdrawAll(state, { at, id, by, why }) {
  let gone = 0;
  for (const { entry, item, kind } of openAsksOf(state)) {
    if (isHold(entry)) continue;
    gone += 1;
    if (kind === "b") delete item.blocked;
    else if (kind === "q") Object.assign(entry, { withdrawnAt: at, withdrawReason: why });
    else Object.assign(entry, { answeredAt: at, answer: null, withdrawReason: why });
    const about = item ?? (entry.item ? findItem(state, entry.item.id) : null);
    about?.comments.push({
      id: `${id}-gone${gone}`,
      kind: "info",
      by,
      at,
      text: `Off Rigo's Needs you because ${why}: "${quoteShort(entry.text)}".`,
      images: [],
    });
    if (item) settleStatus(item);
  }
  if (gone > 0) touch(state, null, at, "agent");
  return gone;
}

/**
 * The question a recorded decision answers: the one open question on its item, or the one named
 * (`answers`: an id, "block" for what was raised, "none"). Approvals are never among them.
 * Returns { found, open: [{ id, text }] } or { error }.
 */
function decidedAsk(state, item, answers) {
  const open = openAsksOf(state)
    .filter((ask) =>
      ask.kind === "c"
        ? item.general && !ask.entry.pending
        : ask.item === item &&
          (ask.kind === "q" || (ask.entry.kind === "question" && !isHold(ask.entry))),
    )
    .map((ask) => ({
      ...ask,
      id:
        ask.kind === "b"
          ? "block"
          : ask.kind === "q"
            ? shortQuestionId(item, ask.entry.id)
            : ask.entry.id,
    }));
  const listed = open.map(({ id, entry }) => ({ id, text: quoteShort(entry.text) }));
  const key = String(answers ?? "").trim();
  if (key === "none") return { found: null, open: listed };
  if (!key) return { found: open.length === 1 ? open[0] : null, open: listed };
  const exact = open.filter(({ id, entry }) => id === key || entry.id === key);
  const named = exact.length
    ? exact
    : open.filter(({ entry }) => key.length >= 4 && String(entry.id ?? "").startsWith(key));
  if (named.length === 1) return { found: named[0], open: listed };
  return {
    error: `${named.length ? `More than one open question starts with ${key}` : `No open question ${key} here`}; nothing was recorded. Open: ${listed.map((ask) => `${ask.id} "${ask.text}"`).join("; ") || "none"}. Use --answers <id>, or --answers none.`,
  };
}

/**
 * Why the agent may not put the item in Waiting or Parked: an open question to Rigo (a card,
 * or what was raised) would drop off his Needs you. null when nothing of his is open.
 */
function heldAway(item) {
  const card = item.comments.find(
    (c) =>
      c.kind === "question" &&
      !c.answer &&
      !c.withdrawnAt &&
      !withDevThread(c) &&
      afterHandBack(item, c),
  );
  const n = item.number;
  const why = "Waiting and Parked hide it from his Needs you, so he'd never see it.";
  if (card) {
    const short = shortQuestionId(item, card.id);
    return `#${n} has a question open for Rigo ("${quoteShort(card.text)}", ${short}). ${why} Take it back first (items unask ${n} ${short} "<why>"), or leave the item where he sees it until he answers.`;
  }
  if (raisedToRigo(item))
    return `#${n} has a ${item.blocked.kind} open for Rigo ("${quoteShort(item.blocked.text)}"). ${why} Clear it first (items unblock ${n}), or leave the item where he sees it until he answers.`;
  return null;
}

/**
 * Every write that puts a question in front of Rigo (a card to him, an escalation, what was raised)
 * ends here: Waiting and Parked hide his questions, so an item with one open comes off hold.
 */
function surfaceToRigo(item) {
  if (isHeld(item) && (openQuestions(item) > 0 || raisedToRigo(item))) unhold(item, "test");
}

/**
 * In words, why a question to Rigo on this item isn't on his Needs you, for the dev thread's wake.
 * Whether it is listed is needsList's answer (stalls.mjs asks it); this only explains a no.
 */
export function hiddenFromRigo(item, { live = true } = {}) {
  if (isHeld(item)) return `the item is ${item.status}`;
  if (item.stashed) return "the item is stashed";
  if (item.status === "done") return "the item is done";
  if (!live) return "it is post-release: it shows once the item is live";
  return null;
}

/** #74: helper questions (cards and a raised question) waiting on the dev thread. */
const devQuestions = (item) =>
  item.comments.filter(
    (c) => c.kind === "question" && !c.answer && !c.withdrawnAt && withDevThread(c),
  ).length + (item.blocked && !item.blocked.answeredAt && withDevThread(item.blocked) ? 1 : 0);

/** Untested checks still waiting on Rigo (not withdrawn, not parked by "Back to agent"). */
export function pendingTests(item) {
  const results = testResults(item);
  return item.comments.filter(
    (c) => c.kind === "test" && results.get(c.id) === null && afterHandBack(item, c),
  );
}

/** What each status reads as on a note (#7). */
const STATUS_LABEL = {
  added: "Added",
  sorted: "Sorted",
  agent: "Agent working",
  test: "Your move",
  waiting: "Waiting",
  parked: "Parked",
  done: "Done",
};

function unhold(item, status) {
  item.status = status;
  delete item.hold;
}

// With flag 38a264c971a0, a mockup or sheet waiting for Rigo's marks makes the item his, so the
// card, list, Home, repo page and phone all read "Waiting on you". The hub turns it on at start
// (setStatusRule from hubFlags); off, marks don't count, as before.
let marksWaitOnRigo = false;
// an agent can't move an item to Test with nothing open for Rigo.
let testNeedsRigo = false;
// an agent can't put an item at Waiting on Rigo: Waiting hides it from his Needs you.
let waitNeedsAsk = false;

/**
 * The hub's status flags, set once at start: open marks make an item Rigo's; Test needs him;
 * Waiting on him needs a question instead.
 */
export function setStatusRule({ marks, testGuard = false, waitGuard = false }) {
  marksWaitOnRigo = marks === true;
  testNeedsRigo = testGuard === true;
  waitNeedsAsk = waitGuard === true;
}

/** Mockups and sheets on the item still waiting for Rigo's marks. */
export const openReviews = (item) =>
  (item.comments ?? []).filter((c) => c.kind === "review" && !c.doneAt && !c.withdrawnAt).length;

/**
 * A short view of an item for lists: counts that say whether it needs Rigo. needsYou (and move)
 * is the one rule every screen reads for "Waiting on you": an open check, question, raised block,
 * his own "Your move", or marks to give.
 */
export function itemSummary(item) {
  const results = [...testResults(item).values()];
  const toTest = pendingTests(item).length;
  const questions = openQuestions(item);
  const blocked = raisedToRigo(item) ? item.blocked.kind : null;
  const reviews = openReviews(item);
  // #7: Rigo put it on his own plate ("Your move", or Reopen) — his until he moves it on.
  const mine = item.status === "test" && Boolean(item.yourMoveAt);
  const marks = marksWaitOnRigo && reviews > 0;
  const needsYou =
    item.status !== "done" &&
    !isHeld(item) &&
    (toTest > 0 || questions > 0 || Boolean(blocked) || mine || marks);
  return {
    tests: results.length,
    toTest,
    failed: results.filter((r) => r === "fail").length,
    questions,
    blocked,
    // pages waiting for his marks (counted whether or not the flag makes them his).
    reviews,
    // #74: helper questions the dev thread answers or escalates; never Rigo's until escalated.
    withDev: devQuestions(item),
    needsYou,
    move: itemMove(item, needsYou),
    hold: isHeld(item) ? (item.hold?.reason ?? null) : null,
    // #7 round 2: closed as "Won't do" — still Done, with the reason as its label.
    wontDo: item.status === "done" ? (item.wontDo?.reason ?? null) : null,
    // #91: where a plumbing item's agent check stands.
    audit: auditState(item),
  };
}

/**
 * #91: a plumbing item's check: "checked" (it passed the item; the auditor looks afterwards), "held"
 * (recorded, but something else on the item keeps it open), "confirmed", "disputed", "reopened" or null.
 */
export function auditState(item) {
  if (kindOf(item) !== "plumbing" || !item.check) return null;
  if (agentPassed(item)) return "checked";
  if (!item.check.audit) {
    if (item.check.reopenedAt) return "reopened";
    return item.status === "done" ? null : "held";
  }
  if (item.check.audit.outcome === "confirmed")
    return item.check.reopenedAt || item.status !== "done" ? "reopened" : "confirmed";
  return "disputed";
}

/**
 * at Test with nothing open for Rigo (no card, question, raised block, page to mark or his own
 * "Your move"), so it sits with its agent. A plumbing item passing on its recorded check is exempt.
 */
export const nothingForRigo = (item) =>
  !(kindOf(item) === "plumbing" && standingCheck(item)) &&
  pendingTests(item).length === 0 &&
  openQuestions(item) === 0 &&
  !raisedToRigo(item) &&
  openReviews(item) === 0 &&
  !(item.status === "test" && item.yourMoveAt);

// How long an item sits at Test with nothing for Rigo before his Me list shows it as stuck.
export const STUCK_AFTER_MS = 2 * 60 * 60_000;

/** an item at Test with nothing for Rigo and no change for STUCK_AFTER_MS; when it went quiet. */
export function stuckSince(item, nowMs) {
  if (item.status !== "test" || item.stashed || item.general || !nothingForRigo(item)) return null;
  const since = item.updatedAt ?? item.createdAt ?? "";
  return since && nowMs - Date.parse(since) >= STUCK_AFTER_MS ? since : null;
}

// A Waiting reason that puts the wait on Rigo: "On Rigo: …", "Rigo's approval of …", "waiting for
// Rigo to …", "go-ahead asked in chat". A mention alone ("despite Rigo's Allow") is not one.
const ON_RIGO =
  /\b(?:on|for|from)\s+(?:Rigo|you)\b|\bRigo(?:'s)?\s+(?:to\s+)?(?:approv|go-?ahead|answer|ok\b|okay|decid|decision|sign|review|call\b|word\b|reply|mark|confirm|test|try|close)|\bgo-?ahead\b/i;

/** Whether a Waiting reason says the item waits on Rigo. */
export const waitsOnRigo = (reason) => typeof reason === "string" && ON_RIGO.test(reason);

/**
 * an agent's item at Waiting on Rigo: Waiting hides it from his Needs you, so nothing is asked of
 * him and it sits with its agent. Its reason and since when.
 */
export function waitingOnRigo(item) {
  if (item.status !== "waiting" || item.stashed || item.general) return null;
  if (!isAgent(item.hold?.by) || !waitsOnRigo(item.hold?.reason)) return null;
  return { since: item.hold.at ?? item.updatedAt ?? "", reason: item.hold.reason };
}

/** Whose move the item is (ITEM_MOVES); `needsYou` from itemSummary when already known. */
export function itemMove(item, needsYou = itemSummary(item).needsYou) {
  if (item.status === "done") return "done";
  if (isHeld(item)) return item.status;
  if (needsYou) return "you";
  if (item.status === "added" || item.status === "sorted") return "new";
  // Includes Test with no open check and no open question: nothing for Rigo, so the agent's (#7).
  return "agent";
}

// Notes the hub writes for Rigo (a status change's reason, his answer to a block) are records of a
// click, not feedback on the fix. Older ones carry no `via`, so their wording marks them too.
const GENERATED_NOTE = new RegExp(
  `^(?:(?:${[...Object.values(STATUS_LABEL), "Won't do"].join("|")}): |Re: )`,
);

/** When Rigo last said something about the item himself: a note, screenshot or voice note (#83). */
function lastFeedbackAt(item) {
  let latest = "";
  for (const c of item.comments) {
    if (isAgent(c.by) || !HUMAN_KINDS.includes(c.kind)) continue;
    if (c.kind === "note" && (c.via || GENERATED_NOTE.test(c.text ?? ""))) continue;
    if (c.at > latest) latest = c.at;
  }
  return latest;
}

/** Whether a test card on the item still decides it: one Rigo hasn't run, or a fail that stands. */
/**
 * Failed checks a later scope decision retired: on a plumbing item, a card Rigo failed before the
 * latest Decided entry tested a scope he then changed, so it no longer holds the item (history kept).
 */
function retiredFails(item) {
  if (item.kind !== "plumbing") return new Set();
  const decidedAt = item.comments
    .filter((c) => c.kind === "decided")
    .reduce((latest, c) => (c.at > latest ? c.at : latest), "");
  if (!decidedAt) return new Set();
  return new Set(
    item.comments
      .filter((c) => c.kind === "result" && c.outcome === "fail" && c.at < decidedAt)
      .map((c) => c.testId),
  );
}

function cardHolds(item) {
  if (pendingTests(item).length > 0) return true;
  const results = testResults(item);
  const retired = retiredFails(item);
  const failedAt = item.comments
    .filter(
      (c) =>
        c.kind === "result" &&
        c.outcome === "fail" &&
        results.get(c.testId) === "fail" &&
        !retired.has(c.testId),
    )
    .reduce((latest, c) => (c.at > latest ? c.at : latest), "");
  return (
    Boolean(failedAt) &&
    !item.comments.some((c) => c.at > failedAt && c.kind === "test" && results.get(c.id) === "pass")
  );
}

/**
 * A plumbing item passes on its standing agent check, unless something on it is Rigo's: a card, a
 * question, what was raised, "Your move". His comment after the check reopens it. Returns whether
 * the check settled the item's status.
 */
function settleAgentCheck(item) {
  const check = standingCheck(item);
  if (!check || isHeld(item)) return false;
  if (lastFeedbackAt(item) > check.at) {
    if (item.status === "done" && !agentPassed(item)) return false;
    item.check = { ...check, reopenedAt: lastFeedbackAt(item) };
    item.status = "agent";
    delete item.passed;
    return true;
  }
  if (cardHolds(item)) return false;
  if (item.status === "done") return agentPassed(item);
  if (openQuestions(item) > 0 || raisedToRigo(item)) return false;
  if (item.status === "test" && item.yourMoveAt) return false;
  unhold(item, "done");
  item.passed = { by: "agent-checked", at: check.at, build: check.build };
  return true;
}

// Status follows the cards: a new test card puts the item in Test (even after an older fail), a
// fail with nothing newer sends it back to its agent, parked checks leave it with the agent, and
// all tests passed with no open question makes it Done.
function settleStatus(item) {
  // Waiting and Parked are set by hand (#7); the cards don't move an item off hold.
  if (isHeld(item)) return;
  // Closed on Rigo's answer: only a card posted after it is a newer check.
  if (item.status === "done" && item.answerPass && !cardAfter(item, item.answerPass.at)) return;
  if (settleAgentCheck(item)) return;
  // #91 + #83: a plumbing item the auditor confirmed reopens when Rigo comments on it after the
  // confirmation; it goes back to the agent for a new check.
  const confirmedAt = auditConfirmed(item) ? item.check.audit.at : "";
  if (confirmedAt && lastFeedbackAt(item) > confirmedAt) {
    item.check = { ...item.check, reopenedAt: lastFeedbackAt(item) };
    item.status = "agent";
    return;
  }
  const retired = retiredFails(item);
  const results = new Map([...testResults(item)].filter(([id]) => !retired.has(id)));
  if (results.size === 0) return;
  const lastFailAt = item.comments
    .filter((c) => c.kind === "result" && c.outcome === "fail" && results.get(c.testId) === "fail")
    .reduce((latest, c) => (c.at > latest ? c.at : latest), "");
  const pending = pendingTests(item);
  // Checks that still count: untested checks parked by a hand-back don't, so an item whose
  // newer checks all passed isn't held back by ones Rigo never ran.
  const counted = item.comments.filter(
    (c) =>
      c.kind === "test" &&
      results.has(c.id) &&
      (results.get(c.id) !== null || afterHandBack(item, c)),
  );
  const outcomes = counted.map((c) => results.get(c.id));
  // A fail is settled once a check posted after it has passed (the fix was tested).
  const failSettled =
    Boolean(lastFailAt) && counted.some((c) => c.at > lastFailAt && results.get(c.id) === "pass");
  if (lastFailAt && pending.some((c) => c.at > lastFailAt)) item.status = "test";
  else if (outcomes.includes("fail") && !failSettled) item.status = "agent";
  else if (pending.length > 0) item.status = "test";
  else if (outcomes.includes(null)) item.status = "agent";
  else {
    // #83: Done needs a passed card newer than Rigo's latest note or screenshot; feedback after
    // the last card (it still doesn't work) reopens the item to Test until a new card passes.
    const feedbackAt = lastFeedbackAt(item);
    const passedSince =
      !feedbackAt ||
      counted.some((c) => results.get(c.id) === "pass" && (c.editedAt ?? c.at) > feedbackAt);
    // Closed as "Won't do" by hand, or Done by the hub once live: a later note doesn't
    // reopen it.
    const closed = item.status === "done" && Boolean(item.wontDo || item.doneLive);
    item.status = openQuestions(item) === 0 && (passedSince || closed) ? "done" : "test";
  }
}

// the hub itself moves an item to Done once it has passed and is live.
let doneWhenLive = false;

/** Whether the hub marks passed, live items Done (the hub's flag, set once at start). */
export function setDoneWhenLive(on) {
  doneWhenLive = on === true;
}

/**
 * an item at Test whose newest check passed and whose release is live, with nothing open
 * for Rigo, goes to Done, recorded as by the hub (agents never mark Done). Returns whether it moved.
 */
export function doneByHub(state, item, { at, id }) {
  if (!doneWhenLive || item.status !== "test" || item.general) return false;
  if (item.stashed || item.reverted || !(item.deployedAt || item.live)) return false;
  if (!checkPassed(item) || pendingTests(item).length > 0) return false;
  if (openQuestions(item) > 0 || raisedToRigo(item) || openReviews(item) > 0) return false;
  item.status = "done";
  delete item.yourMoveAt;
  item.doneLive = { by: "hub", at };
  item.comments.push({
    id: `${id}-done-${item.number}`,
    kind: "info",
    by: "hub",
    at,
    text: "Done: it passed and its release is live, so the hub closed it.",
    images: [],
  });
  state.version = (state.version ?? 0) + 1;
  item.updatedAt = at;
  item.updatedBy = "hub";
  return true;
}

/** every passed, live item still at Test moves to Done (once, at start). Returns how many. */
export function doneAllLive(workItems, at) {
  let moved = 0;
  for (const state of Object.values(workItems ?? {}))
    for (const item of state?.items ?? [])
      if (doneByHub(state, item, { at, id: "live" })) moved += 1;
  return moved;
}

const cardAfter = (item, at) =>
  item.comments.some((c) => c.kind === "test" && !c.withdrawnAt && (c.editedAt ?? c.at) > at);

/**
 * Closes the items Rigo's answer to `question` (on `item`, or on Agent asks) passed or closed,
 * recorded as by the hub, with his answer as the pass. Skips one with something still open for
 * him, a card newer than his answer, or that he reopened after it. Returns how many it closed.
 */
export function closeByAnswer(state, question, item, at) {
  if (!answerCloses(question)) return 0;
  const answer = question.answer;
  const numbers = (state.items ?? []).map((entry) => entry.number);
  let closed = 0;
  for (const number of closeTargets(question, item, numbers)) {
    if ((question.closed ?? []).includes(number)) continue;
    const target = state.items.find((entry) => entry.number === number);
    if (!target || target.general || target.status === "done") continue;
    if (target.stashed || target.reverted || cardAfter(target, answer.at)) continue;
    // He wrote on it after answering ("still off"): his newer word wins.
    if (lastFeedbackAt(target) > answer.at) continue;
    if (pendingTests(target).length > 0 || openQuestions(target) > 0) continue;
    if (raisedToRigo(target) || openReviews(target) > 0) continue;
    unhold(target, "done");
    delete target.yourMoveAt;
    target.answerPass = {
      at: answer.at,
      text: answer.text,
      question: question.id,
      on: item?.general ? ASKS_REF : (item?.number ?? null),
    };
    target.comments.push({
      id: `${question.id}-closes-${number}`,
      kind: "info",
      by: "hub",
      at,
      text: `Done: Rigo answered "${quoteShort(answer.text, 40)}" to "${quoteShort(question.text)}", so the hub closed it.`,
      images: [],
    });
    target.updatedAt = at;
    target.updatedBy = "hub";
    question.closed = [...(question.closed ?? []), number];
    closed += 1;
  }
  if (closed > 0) state.version = (state.version ?? 0) + 1;
  return closed;
}

/** Every answer Rigo already gave that closes items, applied once (at start). Returns how many. */
export function closeAllAnswered(workItems, at) {
  let closed = 0;
  for (const state of Object.values(workItems ?? {}))
    for (const item of withAsks(state))
      for (const question of item?.comments ?? [])
        if (question.kind === "question" && question.answer)
          closed += closeByAnswer(state, question, item, at);
  return closed;
}

// `what` is a short line for the agent ("failed: header overlaps"); Rigo's changes are kept on
// the item until the agent reads them, so the chat can be told exactly what changed.
const entryRef = (item) => (item ? (item.general ? ASKS_REF : `#${item.number}`) : null);

/**
 * Rigo's Feedback on an open entry (one button, three kinds): respond (a reply without picking a
 * choice), better (enough to decide, a note on asking better) or fix (a choice is wrong: back to
 * the agent to rewrite; it stays on his list marked as being rewritten). Logged on the entry.
 */
function entryFeedback(state, body, { at, by, id }) {
  if (isAgent(by)) return { error: "Only Rigo gives feedback on what an agent asked." };
  const found = findEntry(state, body.entry);
  if (!found) return { error: "No such entry in this chat." };
  const { entry, item, kind: entryKind } = found;
  const open = entryKind === "q" ? !entry.answer && !entry.withdrawnAt : !entry.answeredAt;
  if (!open) return { error: "That entry is no longer open." };
  if (!FEEDBACK_KINDS.includes(body.kind))
    return { error: `Feedback is one of ${FEEDBACK_KINDS.join(", ")}.` };
  const text = clip(body.text, MAX.field);
  if (!text) return { error: "Say what you want the agent to know." };
  const question = quoteShort(entry.text);
  let message;
  let option = null;
  if (body.kind === "fix") {
    if (entryKind === "c")
      return { error: "A question from the chat itself can't be sent back; respond instead." };
    option = (entry.options ?? []).find((choice) => choice === body.option) ?? null;
    if (!option) return { error: "Pick the choice that's wrong." };
    entry.rewrite = { at, option, why: text };
    const ref = entryRef(item);
    message = `Rigo sent back your question "${question}": the choice "${option}" is wrong: ${relayText(text)}. Rewrite it and ask again: node desk.mjs items reask ${ref} ${found.key} "<question>" "<label>: <what it does>" "<label>: <what it does>" --rec "<label>" --changes "<what it changes>". It stays on his list as being rewritten until you do.`;
  } else if (body.kind === "respond")
    message = `Rigo replied about your question "${question}" (no choice picked yet): ${relayText(text)}`;
  else
    message = `Rigo had enough to decide "${question}", and says it could be asked better: ${relayText(text)}. Ask that way from now on.`;
  logEvent(state, item, found.key, {
    at,
    by,
    what: "feedback",
    kind: body.kind,
    text,
    ...(option ? { option } : {}),
  });
  tellAgent(state, message, "next", { at, id });
  touch(state, item, at, by);
  return { state, item, comment: entryKind === "q" ? entry : null };
}

/** The release ask on Rigo's list now under key `ref` ("r-" and its batch), or null. */
function releaseAsk(state, ref) {
  const batch = /(?:^|:)r-([\w-]+)$/.exec(String(ref ?? ""))?.[1];
  if (!batch) return null;
  const next = nextReady(state);
  if (next && nextKey(next.number) === batch) return { batch, number: next.number, release: next };
  const proposed = (state.batches ?? []).find(
    (entry) => entry.status === "proposed" && (entry.id === batch || olderKey(entry.id) === batch),
  );
  return proposed ? { batch, number: proposed.number, release: proposed } : null;
}

/**
 * "Already answered": Rigo settled this in the chat, so the entry leaves his list with no choice
 * picked. Never an approval: an Allow ask doesn't run, and a release only hides until it changes.
 */
function askSettled(state, body, { at, by, id }) {
  if (isAgent(by)) return { error: "Only Rigo says an ask is already answered." };
  const asked = releaseAsk(state, body.entry);
  if (asked) {
    putReleaseAway(state, asked.batch, asked.release, at);
    touch(state, null, at, by);
    return { state, settled: `Release ${asked.number} (off your list until it changes)` };
  }
  const found = findEntry(state, body.entry);
  if (!found) return { error: "That ask isn't on the list any more." };
  const { entry, item, kind } = found;
  const open = kind === "q" ? !entry.answer && !entry.withdrawnAt : !entry.answeredAt;
  if (!open) return { error: "That entry is no longer open." };
  if (entry.deployHold || /^Go-ahead to deploy:/.test(entry.text ?? ""))
    return { error: "A deploy is stopped on this one: press Approve or Decline." };
  const why = "Rigo already answered it in the chat";
  if (kind === "q") {
    entry.withdrawnAt = at;
    entry.withdrawReason = why;
  } else if (kind === "c") {
    entry.answeredAt = at;
    entry.answer = null;
    entry.withdrawReason = why;
  } else delete item.blocked;
  const about = item ?? (entry.item ? findItem(state, entry.item.id) : null);
  about?.comments.push({
    id,
    kind: "info",
    by,
    at,
    text: `Already answered in the chat, no choice picked here: "${quoteShort(entry.text)}"`,
    images: [],
  });
  logEvent(state, item, found.key, { at, by, what: "already answered", text: entry.text });
  if (item) settleStatus(item);
  tellAgent(
    state,
    `Rigo says he already answered "${quoteShort(entry.text)}" in the chat; it's off his list with no choice picked. This is not an approval: go by what he wrote. Find it and record it (items decided ${entryRef(item) ?? "<#n>"} "…"); if you can't find it, ask him again.`,
    "next",
    { at, id },
  );
  touch(state, item, at, by);
  return { state, item, settled: quoteShort(entry.text) };
}

/** The agent rewrites an entry Rigo sent back (or any of its open asks): same entry, new words. */
function reask(state, body, { at, by, steps = {} }) {
  if (!isAgent(by)) return { error: "Only the agent rewrites its question." };
  if (steps.error) return { error: steps.error };
  const found = findEntry(state, body.entry);
  if (!found || found.kind === "c") return { error: "No such question or raised entry here." };
  const { entry, item, kind: entryKind } = found;
  const open = entryKind === "q" ? !entry.answer && !entry.withdrawnAt : !entry.answeredAt;
  if (!open) return { error: "That entry is no longer open." };
  const text = clip(body.text, entryKind === "q" ? MAX.text : MAX.field);
  if (!text) return { error: "Say the question." };
  const ruled = entryFields(body);
  if (ruled?.error) return { error: ruled.error };
  const options = (ruled?.options ?? (Array.isArray(body.options) ? body.options : []))
    .map((o) => clip(o, MAX.option))
    .filter(Boolean)
    .slice(0, MAX.options);
  if (options.length < 2) return { error: "A question needs at least two options." };
  const fresh = {
    text,
    options,
    ...(ruled ? { choices: ruled.choices, rec: ruled.rec, changes: ruled.changes } : {}),
    ...(!ruled && body.rec ? { rec: clip(body.rec, 200) } : {}),
    ...(body.why ? { why: clip(body.why, 300) } : {}),
    ...steps,
  };
  const was = entry.rewrite?.option ?? null;
  Object.assign(entry, fresh, { editedAt: at });
  delete entry.rewrite;
  if (entryKind === "b") item.blocked = entry;
  logEvent(state, item, found.key, {
    at,
    by,
    what: "rewritten",
    text,
    ...(was ? { option: was } : {}),
  });
  touch(state, item, at, by);
  return { state, item, comment: entryKind === "q" ? entry : null };
}

/** Entry rules: a deploy hold's choices and what it changes, from the deploy's batch. */
function holdFields(state, deploy, why) {
  const batch = (state.batches ?? []).find((entry) => entry.id === deploy.batch) ?? null;
  const numbers = batch?.items ?? deploy.items ?? [];
  const titled = numbers.map((n) => {
    const title = (state.items ?? []).find((item) => item.number === n)?.title;
    return title ? `#${n} ${title}` : `#${n}`;
  });
  const what = batch?.summary ?? deploy.summary ?? null;
  return {
    type: "pre-release",
    deployHold: deploy.id,
    options: ["Approve", "Decline"],
    choices: [
      { label: "Approve", does: releaseWords(state, "the deploy goes on and the batch goes live") },
      { label: "Decline", does: "the deploy stays stopped; nothing more goes live" },
    ],
    why,
    changes: clip(
      releaseWords(
        state,
        `Goes live${batch ? ` with batch #${batch.number}` : ""}: ${[what, titled.join(", ")].filter(Boolean).join(" — ") || "this deploy"}`,
      ),
      300,
    ),
  };
}

/** Entry rules: a status with nothing to decide, on the item's History ('info'), not Needs you. */
function infoNote(state, item, { id, by, at, text }) {
  const comment = { id, kind: "info", by, at, text, images: [] };
  item.comments.push(comment);
  touch(state, item, at, by);
  return { state, item, comment };
}

/**
 * Entry rules: a Done or parked item needs nothing more from Rigo, so what it raised, its open
 * questions and the Allow asks about it leave his list, each named on the item's History.
 */
function settleEntries(state, item, { id, by, at, status }) {
  const why = status === "done" ? "the item is Done" : "the item is parked";
  const gone = [];
  if (item.blocked && !item.blocked.answeredAt) {
    gone.push(`what was raised ("${quoteShort(item.blocked.text)}")`);
    delete item.blocked;
  }
  for (const card of item.comments) {
    if (card.kind !== "question" || card.answer || card.withdrawnAt) continue;
    card.withdrawnAt = at;
    card.withdrawReason = why;
    gone.push(`the question "${quoteShort(card.text)}"`);
  }
  for (const ask of openChatAsks(state)) {
    if (!ask.pending || findItem(state, ask.pending.body?.item) !== item) continue;
    ask.answeredAt = at;
    ask.answer = null;
    ask.withdrawReason = why;
    gone.push(`the ask "${quoteShort(ask.text)}"`);
  }
  if (gone.length === 0) return;
  item.comments.push({
    id: `${id}-settled`,
    kind: "info",
    by,
    at,
    text: `Off Rigo's Needs you because ${why}: ${gone.join("; ")}.`,
    images: [],
  });
}

function touch(state, item, at, by, what) {
  state.version += 1;
  if (!isAgent(by)) {
    state.humanVersion = state.version;
    state.lastHumanAt = at;
  }
  if (item) {
    item.updatedAt = at;
    item.updatedBy = by;
    // An item that leaves Done (reopened, or a new check from the agent) is no longer "Won't do".
    if (item.status !== "done") {
      delete item.wontDo;
      delete item.doneLive;
      delete item.answerPass;
    }
    // "Your move" set by hand lasts while the item stays at Test.
    if (item.status !== "test") delete item.yourMoveAt;
    if (!isAgent(by) && what) {
      item.lastHumanAt = at;
      // Rigo answered on the item: whatever was raised to him is his to have seen.
      if (item.blocked) item.blocked = { ...item.blocked, answeredAt: at };
    }
    // A switch flipped twice (flag, pin, stash) reads as its latest position, not both.
    const toggle = (text) =>
      /^(flag o|pinned|unpinned|stashed|unstashed)/.exec(text)?.[1]?.replace(/^un/, "");
    if (!isAgent(by) && what)
      item.changes = [
        ...(item.changes ?? []).filter(
          (change) => toggle(what) === undefined || toggle(change.what) !== toggle(what),
        ),
        { version: state.version, what: String(what).slice(0, MAX_WHAT) },
      ]
        .filter((change) => change.version > seenOf(state, item))
        .slice(-MAX_CHANGES);
  }
}
/** The last change version the agent has read on this item. */
const seenOf = (state, item) => item.agentSeen ?? state.agentSeen ?? 0;
const firstLine = (text) => String(text ?? "").split("\n")[0];
/** "Skip / decide later" and the like: Rigo put the question off, he didn't decide it. */
export const isSkip = (answer, options = []) =>
  /^\s*(skip\b|decide later\b|later\b|not now\b)/i.test(String(answer ?? "")) &&
  !offered(answer, options);
/** The answer is one of the question's own choices ("Not now: leave CI as is" is a decision). */
const labelOf = (choice) => splitChoice(choice).label.trim().toLowerCase();
const offered = (answer, options) =>
  (options ?? []).some(
    (option) => !isSkipChoice(labelOf(option)) && labelOf(option) === labelOf(answer),
  );

// #73: a wake relays Rigo's words whole (an answer, a note, why a check failed): up to 1,000
// characters, then a pointer to the item. The question it answers is only quoted short.
export const RELAY_MAX = 1000;
export function relayText(text, max = RELAY_MAX) {
  const flat = String(text ?? "")
    .trim()
    .replace(/\s*\n\s*/g, " / ");
  return flat.length > max ? `${flat.slice(0, max)}… (more on the item)` : flat;
}
const quoteShort = (text, max = 120) => {
  const line = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
// Room for a short quote plus the relayed text and its pointer.
const MAX_WHAT = RELAY_MAX + 200;

const MAX_PAST_HELPERS = 5;
/** #85: records `actor` as the item's helper chat (the one before it moves to `pastHelpers`). */
export function noteHelper(item, actor, at) {
  if (!actor) return;
  if (item.helper?.thread === actor) {
    item.helper.lastAt = at;
    return;
  }
  if (item.helper)
    item.pastHelpers = [...(item.pastHelpers ?? []), item.helper].slice(-MAX_PAST_HELPERS);
  item.helper = { thread: actor, since: at, lastAt: at };
}

/**
 * One change to a chat's items: create, update, status, comment, result (pass/fail a test card),
 * answer (a question card) or remove. Returns { state, item?, comment? } or { error }.
 */
function viewGate(state) {
  const gate = deployGate(state, null);
  return {
    batch: gate.batch?.id ?? null,
    batchNumber: gate.batch?.number ?? null,
    unpassed: gate.unpassed,
    blockers: gate.blockers,
  };
}

/**
 * One write to a chat's Work Items. What it did to each Needs you entry is logged on the entry's
 * item.
 */
export function changeItems(current, body, context) {
  const result = changeItemsOnce(current, body, context);
  if (result.error) return { ...result, error: releaseWords(current, result.error) };
  if (!result.state) return result;
  // Whatever kept a checked item open may be settled by this write.
  if (result.item) settleAgentCheck(result.item);
  settleReleases(result.state, context.at);
  if (body.keepRaised === true && !isAgent(context?.by)) keepRaised(current, result.item, body.op);
  // Allow asks: a question let through because the hub links its commits carries those links.
  if (isAgent(context?.by)) addBuiltLinks(result.state, body, context);
  if (isAgent(context?.by) && needsContext(body)) addWhere(result.state, body, context);
  // "Already answered" writes its own line.
  if (body.op === "ask-settled") return result;
  recordHistory(current, result.state, body, context);
  return result;
}

/** After a change to what has passed: pressed releases that no longer hold, and what is on offer. */
function settleReleases(state, at) {
  endBrokenPresses(state, { at });
  autoRelease(state, at);
  // Since when the release on offer is what it is: a "deploy" typed before that isn't for it.
  const offer = releaseOffer(state);
  if (state.releaseOffered?.offer !== offer) state.releaseOffered = { at, offer };
}

/**
 * Anything Rigo writes on an item counts as his answer to what is raised on it. The Work Item
 * screen answers each ask by itself, so it says when a write is about something else.
 */
function keepRaised(before, item, op) {
  if (!item || !["comment", "answer", "result"].includes(op)) return;
  const raised = before?.items?.find((entry) => entry.id === item.id)?.blocked;
  if (raised) item.blocked = structuredClone(raised);
}

function changeItemsOnce(current, body, context) {
  const {
    at,
    by,
    id,
    actor,
    owner = null,
    repoBusy = null,
    productionHosts = [],
    // Repos' public test sites (hosts), which cards may point at like a preview.
    testHosts = [],
    role = null,
    proof = null,
    // The chat's GitHub repo ("owner/name"), for commit links in an Allow ask.
    repo = null,
    // #98: the hand-off rules (handoffs.mjs).
    handoffs = false,
    // The hub's own release flags (hubFlags.mjs), by key.
    hubFlags = {},
    // When Rigo last wrote in this chat, as its machine reports it.
    rigoSpokeAt = null,
  } = context;
  const state = structuredClone(current ?? emptyItems());
  state.items ??= [];
  const op = body?.op;
  // Allow asks: a question or approval that names a page, artifact, PR or commit links it.
  const gap = isAgent(by) ? namedLinkGap(state, body, repo) : null;
  if (gap) return { error: gap };
  // No question asks Rigo to merge or review a PR.
  const prGap = isAgent(by) ? prAskGapOf(body) : null;
  if (prGap) return { error: prGap };
  // No question only asks Rigo to confirm what he already settled.
  const confirmGap = isAgent(by) ? confirmGapOf(state, body, { at, rigoSpokeAt }) : null;
  if (confirmGap) return { error: confirmGap };
  // An ask or review reaches Rigo with its context lines, or not at all.
  const unexplained =
    hubFlags.askContextRules === true && isAgent(by) && needsContext(body)
      ? contextGap(body)
      : null;
  if (unexplained) return { error: unexplained };
  // #93: with the who-may-do-what rules on, the hub names the sender's role and the table is
  // checked before anything runs. "Only with Rigo's OK" becomes an Allow / Decline ask for him.
  if (role) {
    const verdict = checkOp(role, body, {
      item: findItem(state, body?.item) ?? null,
      proof,
      actor,
      handoffs,
    });
    if (verdict?.error) return { error: verdict.error };
    // The Front-end agent only proposes items; Rigo's Allow creates one.
    const proposal =
      op === "create" && role !== "rigo" && String(state.record ?? "").split("|")[1] === "frontend";
    // A proposal says what led to it; the hub builds what Allow starts.
    const unled =
      proposal && hubFlags.askContextRules === true
        ? contextGap({ ...body, changes: "Allow creates the item" })
        : null;
    if (unled) return { error: unled };
    if (verdict?.ask || proposal)
      return askRigoFirst(state, body, {
        at,
        id,
        actor,
        // Allow asks: what the agent wants and why, what each answer does, the item it's about.
        item: findItem(state, body?.item) ?? null,
        proof,
        repo,
        background: proposal ? proposalBackground(state, body) : null,
      });
    if (op === "auditor-request") {
      // Rigo's own: the chat named (or, from his Allow, the chat that asked) becomes the auditor.
      // #98: the auditor asking again names no chat: it is itself.
      const named = body.thread ?? (handoffs && role === "auditor" ? actor : null);
      const thread = typeof named === "string" ? named.trim() : "";
      if (!/^[\w:%.-]{8,200}$/.test(thread)) return { error: "Name the auditor chat." };
      return { state, auditor: thread };
    }
  }
  if (op === "create") {
    const title = clip(body.title, MAX.title);
    if (!title) return { error: "A work item needs a title." };
    if (state.items.length >= MAX.items) return { error: "This chat has too many items." };
    const type = ITEM_TYPES.includes(body.type) ? body.type : "bug";
    const item = {
      id,
      number: state.nextNumber,
      type,
      title,
      details: optional(body.details, MAX.text),
      area: optional(body.area, 60)?.replace(/^@/, "") ?? null,
      link: optional(body.link, MAX.field),
      right: optional(body.right, MAX.field),
      images: images(body.images),
      urgent: body.urgent === true,
      // #91: ui (a card for Rigo) unless the dev thread says plumbing.
      kind: ITEM_KINDS.includes(body.kind) ? body.kind : "ui",
      // #69, contract decision 4: every item merges into the dev branch behind its own flag, off
      // on live until its batch's release branch turns it on. Rigo's Flag switch opts one out.
      flagged: body.flagged !== false,
      status: "added",
      createdAt: at,
      createdBy: by,
      updatedAt: at,
      updatedBy: by,
      comments: [],
    };
    if (body.kind !== undefined && !ITEM_KINDS.includes(body.kind))
      return { error: `kind is ${ITEM_KINDS.join(" or ")}` };
    // #91: Rigo's Flag switch set off at creation is his flag change, in the item's history.
    if (body.flagged === false && !isAgent(by)) item.flagOffBy = { by, at };
    if (body.tell !== undefined && !TELL_MODES.includes(body.tell))
      return { error: `tell is ${TELL_MODES.join(" or ")}` };
    if (body.tell !== undefined && isAgent(by))
      return { error: "Only Rigo sends an item to the agent." };
    state.nextNumber += 1;
    state.items.push(item);
    touch(state, item, at, by, "new item");
    if (body.tell) {
      // #8: sent from the phone as "Do it next" or "Stop and do this now": the agent is told
      // straight away, whatever the chat's mode, and the hub's usual wake doesn't repeat it.
      tellAgent(state, phoneMessage(body.tell, item.details ?? item.title, item), body.tell, {
        at,
        id,
      });
      item.handedAt = at;
      state.toldVersion = state.humanVersion;
    }
    return { state, item };
  }
  if (op === "message") {
    // #8: a word to the chat's agent from the phone, with no item: an answer, or a steer note.
    if (isAgent(by)) return { error: "Only Rigo messages the agent." };
    const text = clip(body.text, MAX.text);
    if (!text) return { error: "A message needs text." };
    const tell = body.tell ?? "next";
    if (!TELL_MODES.includes(tell)) return { error: `tell is ${TELL_MODES.join(" or ")}` };
    tellAgent(state, phoneMessage(tell, text, null), tell, { at, id });
    return { state };
  }

  if (op === "later") {
    if (isAgent(by)) return { error: "Only Rigo sets when Later is picked up." };
    if (!LATER_TIME.test(String(body.time ?? ""))) return { error: "time is HH:MM (24-hour)" };
    state.laterTime = body.time;
    if (body.zone !== undefined) {
      if (!validZone(body.zone)) return { error: "zone is a time zone like America/New_York" };
      state.laterZone = body.zone;
    }
    touch(state, null, at, by);
    return { state };
  }
  if (op === "handover") {
    // Rigo hands saved (Later) feedback to the agent: one item, or all of it (`item` omitted).
    if (isAgent(by)) return { error: "Only Rigo hands feedback over." };
    const targets = body.item
      ? [findItem(state, body.item)].filter(Boolean)
      : state.items.filter((entry) => unreadChanges(entry, seenOf(state, entry)).length > 0);
    if (body.item && targets.length === 0)
      return { error: `No work item ${body.item} in this chat.` };
    for (const entry of targets) entry.handedAt = at;
    if (!body.item) state.lastPickupAt = at;
    state.version += 1;
    state.humanVersion = state.version;
    return { state, handed: targets.map((entry) => entry.number) };
  }
  if (op === "told") {
    // A window told the agent about changes up to `version` itself, so the hub doesn't again.
    if (isAgent(by)) return { error: "Only Rigo's windows record what the agent was told." };
    const version = Number(body.version);
    if (!Number.isInteger(version) || version < 0) return { error: "version is a number" };
    state.toldVersion = Math.max(state.toldVersion ?? 0, Math.min(version, state.version));
    return { state };
  }
  if (op === "mode") {
    if (isAgent(by)) return { error: "Only Rigo switches how the agent works." };
    if (!WORK_MODES.includes(body.mode)) return { error: `mode is ${WORK_MODES.join(", ")}` };
    state.mode = body.mode;
    touch(state, null, at, by);
    return { state };
  }

  // #68: another chat acting on these items (a helper) never proposes, starts or ends a release.
  const helper = isAgent(by) && Boolean(actor && owner && actor !== owner);
  if (op.startsWith("deploy-"))
    return changeDeploys(state, body, {
      at,
      by,
      id,
      actor,
      helper,
      repoBusy,
      rules: Boolean(role),
      machines: context.machines ?? [],
    });
  if (
    [
      "release-propose",
      "release-override",
      "release-leave-out",
      "release-put-back",
      "release-add",
    ].includes(op) ||
    (op === "release-snooze" && body.batch === nextKey(nextNumber(state)))
  ) {
    if (helper) return { error: "A helper never changes a release; the dev thread does." };
    const result = changeNext(state, body, { rigo: !isAgent(by) });
    if (!result.error && op !== "release-propose") touch(state, null, at, by);
    return result;
  }
  if (op.startsWith("release-")) {
    const key = /^older-(.+)$/.exec(String(body.batch ?? ""));
    if (op === "release-snooze" && key) body = { ...body, batch: key[1] };
    const result = changeBatches(state, body, {
      at,
      who: isAgent(by) ? (actor ?? "agent") : "rigo",
      rigo: !isAgent(by),
      helper,
    });
    if (!result.error) touch(state, null, at, by);
    // Rigo's Approve or Decline on the hub reached nobody: a batch is no item change, so
    // the changes wake had nothing to say. Tell the dev thread once, with its next step.
    if (!result.error && result.batch && (op === "release-approve" || op === "release-decline"))
      tellAgent(state, batchDecisionMessage(result.batch), "next", { at, id: `batch-${id}` });
    return result;
  }
  if (op.startsWith("chat-ask")) return changeChatAsks(state, body, { ...context, at, by, id });
  if (op === "entry-feedback") return entryFeedback(state, body, { at, by, id });
  if (op === "reask") {
    if (isAgent(by)) {
      const unplain = plainAskGap(body);
      if (unplain) return { error: unplain };
    }
    const steps = stepsOf(body);
    const unlinked =
      isAgent(by) && hubFlags.stepLinks === true ? unlinkedStepGap(steps.steps) : null;
    if (unlinked) return { error: unlinked };
    if (steps.steps && body.agentCant) steps.agentCant = clip(String(body.agentCant).trim(), 200);
    return reask(state, body, { at, by, steps });
  }
  if (op === "ask-settled") return askSettled(state, body, { at, by, id });
  // What Rigo does, step by step, on a new ask or a rewritten one.
  const checklist = isAgent(by) ? stepsOf(body) : {};
  if (checklist.error) return { error: checklist.error };
  const unlinked = hubFlags.stepLinks === true ? unlinkedStepGap(checklist.steps) : null;
  if (unlinked) return { error: unlinked };
  // Asks in plain language; commands only in a checklist that says why an agent can't.
  if (isAgent(by) && isAskWrite(body)) {
    const unplain = plainAskGap(body);
    if (unplain) return { error: unplain };
    const agentCant = String(body.agentCant ?? "").trim();
    if (checklist.steps && agentCant) checklist.agentCant = clip(agentCant, 200);
  }
  if (op === "ask-general")
    return askGeneral(state, body, {
      at,
      by,
      id,
      actor,
      helper,
      checklist,
    });

  const item = findItem(state, body?.item);
  if (!item)
    return {
      error:
        String(body?.item ?? "") === ASKS_REF
          ? "This chat has no Agent asks yet."
          : `No work item ${body?.item ?? ""} in this chat.`,
    };
  if (item.general) {
    if (!ASKS_OPS.has(op))
      return { error: "Agent asks only holds questions: answer, skip, withdraw or decide them." };
    if (op === "comment" && (body.kind ?? "note") !== "question")
      return { error: 'Agent asks only holds questions: items ask-general "<question>" …' };
  }
  // #85: the helper chat building this item, from its check-ins (the write's actor stamp), so a
  // failed card goes back to the same helper. Agent asks isn't built by anyone.
  // A nudge from another chat (stalls.mjs) isn't building the item: it never becomes its helper.
  const nudge = op === "comment" && body.nudge === true;
  if (helper && !item.general && !nudge) {
    noteHelper(item, actor, at);
    // #98 gap 6: helpers sharing an item each stay its helper.
    if (handoffs) noteSharedHelper(item, actor, at);
  }

  if (op === "update") {
    if ("title" in body) {
      const title = clip(body.title, MAX.title);
      if (!title) return { error: "A work item needs a title." };
      item.title = title;
    }
    if ("type" in body) {
      if (!ITEM_TYPES.includes(body.type)) return { error: "type is bug, fix or feature" };
      item.type = body.type;
    }
    for (const [field, max] of [
      ["details", MAX.text],
      ["link", MAX.field],
      ["right", MAX.field],
    ])
      if (field in body) item[field] = optional(body[field], max);
    if ("area" in body) item.area = optional(body.area, 60)?.replace(/^@/, "") ?? null;
    if ("urgent" in body) item.urgent = body.urgent === true;
    if ("images" in body) item.images = images(body.images);
    touch(state, item, at, by, "edited");
    return { state, item };
  }
  if (op === "status") {
    // Rigo or the agent moves an item to any status (#7). Waiting and Parked need a reason;
    // elsewhere a reason is optional and goes on the item as a note.
    if (!ITEM_STATUSES.includes(body.status))
      return { error: `status is one of ${ITEM_STATUSES.join(", ")}` };
    const reason = clip(body.reason, MAX.field);
    const held = HOLD_STATUSES.includes(body.status);
    if (held && !reason)
      return {
        error:
          body.status === "waiting"
            ? "Say who or what it's waiting on."
            : "Say when to pick it up again.",
      };
    // Close as "Won't do" (#7 round 2): Done, with a short reason that labels it in Done.
    const wontDo = body.outcome === "wontdo";
    if (body.outcome !== undefined && body.outcome !== "done" && !wontDo)
      return { error: "outcome is done or wontdo" };
    if (wontDo && body.status !== "done") return { error: "Won't do closes the item: status done" };
    if (wontDo && !reason) return { error: "Say why it won't be done." };
    // Waiting and Parked fold an item's questions away from Rigo's Needs you, so an agent
    // can't hold an item while a question to him is open (he'd never see it). Rigo may.
    // Entry rules: parking takes what the item raised off his list instead (settleEntries).
    const settles = body.status === "done" || body.status === "parked";
    if (held && isAgent(by) && !settles) {
      const hidden = heldAway(item);
      if (hidden) return { error: hidden };
    }
    // Waiting hides the item from Rigo, so a wait on him is a question he never sees.
    if (waitNeedsAsk && isAgent(by) && body.status === "waiting" && waitsOnRigo(reason))
      return {
        error: `#${item.number} can't wait on Rigo: Waiting hides it from his Needs you, so he'd never see it. Ask him instead (items ask ${item.number} "<question>" "<label>: <what it does>" …), or raise it (items block ${item.number} question "<what you need>"), and leave the item where he sees it. If he only has to try it or close it, post a test card (items test ${item.number} …). Waiting is for someone or something else.`,
      };
    // Test is for Rigo; an agent moving an item there leaves him something to do.
    if (
      testNeedsRigo &&
      isAgent(by) &&
      body.status === "test" &&
      item.status !== "test" &&
      nothingForRigo(item)
    )
      return {
        error: `Nothing open for Rigo on #${item.number}, so it can't go to Test. Post a test card first (items test ${item.number} …), put a page on his review queue (items review ${item.number} …), or record what it waits on (items status ${item.number} waiting "<who or what>").`,
      };
    const reopened = item.status === "done" && body.status !== "done";
    // Moved off its pass, or by Rigo: the check it has no longer passes it.
    if (
      standingCheck(item) &&
      (agentPassed(item) ? reopened : !isAgent(by) && body.status !== "done")
    ) {
      item.check = { ...item.check, reopenedAt: at };
      delete item.passed;
    }
    item.status = body.status;
    if (held) item.hold = { reason, by, at };
    else delete item.hold;
    if (wontDo) item.wontDo = { reason, by, at };
    else delete item.wontDo;
    if (!isAgent(by)) {
      // Rigo sends it to the agent: what was waiting on him is parked, like "Back to agent".
      if (body.status === "agent") item.handedBackAt = at;
      // Rigo puts it back on his own plate: the checks parked by an earlier hand-back count again,
      // and it reads "Your move" even with nothing open (a reopened item, a decision to make).
      if (body.status === "test") {
        delete item.handedBackAt;
        item.yourMoveAt = at;
      }
    } else delete item.yourMoveAt;
    if (reason)
      item.comments.push({
        id,
        kind: "note",
        by,
        at,
        text: `${wontDo ? "Won't do" : STATUS_LABEL[body.status]}: ${reason}`,
        images: [],
        via: "status",
      });
    if (settles) settleEntries(state, item, { id, by, at, status: body.status });
    touch(
      state,
      item,
      at,
      by,
      wontDo
        ? `closed as won't do: ${reason}`
        : `${reopened ? "reopened, " : ""}moved to ${body.status}${reason ? `: ${reason}` : ""}`,
    );
    return { state, item };
  }
  if (op === "remove") {
    state.items = state.items.filter((other) => other !== item);
    touch(state, null, at, by);
    return { state, item };
  }
  if (op === "comment") {
    const allowed = isAgent(by) ? [...AGENT_KINDS, "proof"] : HUMAN_KINDS;
    const kind = body.kind ?? "note";
    if (!allowed.includes(kind))
      return { error: `${isAgent(by) ? "Agents" : "You"} can post ${allowed.join(", ")}.` };
    const text = clip(body.text, MAX.text);
    const pictures = images(body.images);
    if (!text && pictures.length === 0) return { error: "A comment needs text or a picture." };
    const comment = { id, kind, by, at, text, images: pictures };
    // What Rigo meant his reply as (Answer, Feedback, Other). Feedback is a training note for
    // the agent the auditor reads. Optional and additive: older entries stay untyped.
    if (!isAgent(by) && body.reply !== undefined && body.reply !== null) {
      if (!REPLY_TYPES.includes(body.reply))
        return { error: `A reply type is one of: ${REPLY_TYPES.join(", ")}.` };
      comment.reply = body.reply;
    }
    // Entry rules: a status with nothing to decide is History, not a question for Rigo.
    if (kind === "question" && isAgent(by) && body.type === INFO_TYPE) {
      if (item.general)
        return {
          error:
            'A status with nothing to decide goes on its item\'s History (items note <#n> "…"), not on Agent asks.',
        };
      return infoNote(state, item, { id, by, at, text });
    }
    const ruled = kind === "question" && isAgent(by) ? entryFields(body) : null;
    if (ruled?.error) return { error: ruled.error };
    if (kind === "question") {
      const options = Array.isArray(ruled?.options ?? body.options)
        ? (ruled?.options ?? body.options)
            .map((o) => clip(o, MAX.option))
            .filter(Boolean)
            .slice(0, MAX.options)
        : [];
      if (options.length < 2) return { error: "A question needs at least two options." };
      comment.options = options;
      if (ruled) Object.assign(comment, { choices: ruled.choices, changes: ruled.changes });
      comment.answer = null;
      // Its type (blocking, question, pre-release, post-release), why and recommendation.
      const typed = isAgent(by) ? needFields(body, { item: !item.general }) : {};
      if (typed.error) return { error: typed.error };
      Object.assign(comment, typed);
      if (isAgent(by)) Object.assign(comment, cardContext(body), checklist);
      if (ruled) comment.rec = ruled.rec;
      // #74: a helper's question goes to its dev thread first (the helper names its chat).
      // #93: Rigo changed that: with the rules on, a helper asks him directly.
      if (helper && !role) comment.routed = actor;
    }
    if (kind === "test" && !text) return { error: "A test card needs what to check." };
    if (kind === "proof") {
      if (!PROOF_LEVELS.includes(body.level))
        return { error: `A proof is one of: ${PROOF_LEVELS.join(", ")}.` };
      if (!text) return { error: "A proof needs what was proved." };
      if (body.level === "e2e" && pictures.length === 0)
        return { error: "An end-to-end proof needs at least one screenshot (--image <file>)." };
      comment.level = body.level;
      const result = optional(body.result, MAX.field);
      if (result) comment.result = result;
      const build = optional(body.build, 64);
      if (build) comment.build = build;
    }
    if (kind === "review") {
      // a mockup or sheet for Rigo to mark: what it is, its page, phone or computer.
      if (!REVIEW_KINDS.includes(body.review))
        return { error: `A review card is one of: ${REVIEW_KINDS.join(", ")}.` };
      const link = optional(body.link, MAX.field);
      if (!link || !/^https?:\/\//.test(link))
        return { error: "A review card needs the page's link (http or https)." };
      if (!text) return { error: "A review card needs what to mark." };
      comment.review = body.review;
      comment.link = link;
      Object.assign(comment, cardContext(body));
      if (body.changes) comment.changes = clip(body.changes, 300);
      // The link rides in the text too, so the item's thread shows it as a plain note.
      if (!text.includes(link)) comment.text = clip(`${text} ${link}`, MAX.text);
      if (BLOCK_WHERE.includes(body.where)) comment.where = body.where;
    }
    if (kind === "test") {
      const target = testTarget(state, item, body, null, productionHosts, testHosts);
      if (target.error) return { error: target.error };
      // Reviews ask for judgment, after the agent's own proof.
      if (isAgent(by)) {
        const gap = reviewGap(item, { text, judge: body.judge });
        if (gap) return { error: gap };
        comment.judge = clip(String(body.judge).trim(), 200);
        // What the preview can't show (a chat on another machine it couldn't copy).
        const cantShow = optional(body.cantShow, MAX.field);
        if (cantShow) comment.cantShow = cantShow;
      }
      comment.build = target.build;
      comment.preview = target.preview;
      comment.pass = optional(body.pass, MAX.field);
      Object.assign(comment, cardContext(body));
      if (body.changes) comment.changes = clip(body.changes, 300);
      const checked = cardCheck(body, {
        preview: target.preview,
        where: body.where,
        pictures,
        at,
        repo: repo ?? state.app,
        rules: hubFlags.cardRules === true,
      });
      if (checked.error) return { error: checked.error };
      setCardCheck(comment, checked);
      // A card on the live app is post-release (it's already live: the hub refuses one
      // before the deploy); a preview card stays as it was.
      setPostRelease(comment, productionHosts, testHosts);
    }
    // #8: whether the check can be done on the phone or needs a computer; unsaid, the phone guesses.
    if (kind === "test" && BLOCK_WHERE.includes(body.where)) comment.where = body.where;
    // A new check from the dev thread is Rigo's move again: it takes the item off hold.
    if (isHeld(item) && isAgent(by) && kind === "test" && !helper) unhold(item, "test");
    item.comments.push(comment);
    // A question to Rigo (any agent's, a helper's too unless routed) does as well.
    if (isAgent(by) && kind === "question") surfaceToRigo(item);
    // #98 gap 5: a merge note from any agent records the merge on the item too (the cut guard
    // and the batch checks read it), as `progress merged` does.
    const merged = handoffs && isAgent(by) && kind === "note" ? mergeNoteSha(text) : null;
    if (merged) {
      item.progress = { stage: "merged", text: clip(text, MAX.field), at };
      noteMerge(item, merged, actor ?? null, at);
    }
    settleStatus(item);
    touch(
      state,
      item,
      at,
      by,
      `${REPLY_RELAY[comment.reply] ?? kind}: ${relayText(text) || "a picture"}`,
    );
    return { state, item, comment };
  }
  if (op === "result") {
    if (isAgent(by)) return { error: "Only Rigo passes or fails a check." };
    const test = item.comments.find((c) => c.id === body.test && c.kind === "test");
    if (!test) return { error: "No such check on this item." };
    if (test.withdrawnAt) return { error: "That check was withdrawn." };
    if (body.outcome !== "pass" && body.outcome !== "fail")
      return { error: "outcome is pass or fail" };
    const comment = {
      id,
      kind: "result",
      by,
      at,
      testId: test.id,
      outcome: body.outcome,
      text: clip(body.text, MAX.text),
      images: images(body.images),
    };
    item.comments.push(comment);
    settleStatus(item);
    touch(
      state,
      item,
      at,
      by,
      // #85: a fail on a helper's item comes whole in the hub's failed-card wake, with its helper.
      body.outcome === "fail" && item.helper
        ? `failed "${quoteShort(test.text)}" (the full note and the helper's chat are in the hub's failed-card message)`
        : `${body.outcome === "pass" ? "passed" : "failed"} "${quoteShort(test.text)}"${comment.text ? `: ${relayText(comment.text)}` : ""}`,
    );
    return { state, item, comment };
  }
  if (op === "answer") {
    const found = findQuestion(item, body.question);
    if (found.error) return { error: found.error };
    const { question } = found;
    if (question.withdrawnAt) return { error: "The agent withdrew that question." };
    if (question.answer && isAgent(by)) return { error: "That question is already answered." };
    // #74: the dev thread answers a helper's question that is still with it; the rest are Rigo's.
    if (isAgent(by)) {
      if (helper) return { error: "A helper never answers a question; its dev thread does." };
      if (!withDevThread(question))
        return { error: "Only Rigo answers a question on his list. Never answer for Rigo." };
    }
    const answer = clip(body.answer, MAX.field);
    if (!answer) return { error: "An answer needs text." };
    // A skip is not a decision: the question stays open on his Needs you list.
    if (!isAgent(by) && isSkip(answer, question.options)) {
      question.skipped = { at, by };
      touch(state, item, at, by, `skipped for now: "${quoteShort(question.text)}"`);
      return { state, item, comment: question };
    }
    question.answer = { text: answer, by, at };
    // #75: Rigo's answer is a decision: it lands on the item as a Decided entry.
    if (!isAgent(by))
      item.comments.push(
        decidedEntry({
          id: `${id}-d`,
          by,
          at,
          text: `${firstLine(question.text)} → ${answer}`,
          source: item.general
            ? `his answer on ${ASKS_TITLE}`
            : "his answer to the question on this item",
        }),
      );
    settleStatus(item);
    if (!isAgent(by)) closeByAnswer(state, question, item, at);
    touch(
      state,
      item,
      at,
      by,
      isAgent(by)
        ? `answered "${quoteShort(question.text)}": ${relayText(answer)}`
        : `Decided: "${quoteShort(question.text)}" → ${relayText(answer)}`,
    );
    return { state, item, comment: question };
  }
  if (op === "escalate") {
    // #74: the dev thread passes a helper's question on to Rigo (his call: scope, security, cost,
    // anything users see). `question` is a card id (or prefix) or "block" for what was raised.
    if (!isAgent(by)) return { error: "Only the dev thread escalates a helper's question." };
    if (helper) return { error: "A helper's question goes to its dev thread; it escalates." };
    if (body.question === "block") {
      if (!item.blocked || item.blocked.answeredAt || !withDevThread(item.blocked))
        return { error: "Nothing a helper raised is waiting on you on that item." };
      item.blocked = { ...item.blocked, escalatedAt: at };
      surfaceToRigo(item);
      touch(state, item, at, by);
      return { state, item };
    }
    const found = findQuestion(item, body.question);
    if (found.error) return { error: found.error };
    const { question } = found;
    if (!withDevThread(question) || question.answer || question.withdrawnAt)
      return { error: "That question isn't a helper's open question waiting on you." };
    question.escalatedAt = at;
    surfaceToRigo(item);
    settleStatus(item);
    touch(state, item, at, by);
    return { state, item, comment: question };
  }
  if (op === "decided") {
    // #75: a decision Rigo made anywhere (a doc comment, chat, phone) is written on its item before
    // anyone acts on it; the item, not the chat, is the record. Helpers never record one.
    if (isAgent(by) && helper)
      return { error: "A helper never records Rigo's decisions; its dev thread does." };
    const text = clip(body.text, MAX.field);
    if (!text) return { error: "Say what was decided." };
    const asked = decidedAsk(state, item, body.answers);
    if (asked.error) return { error: asked.error };
    const comment = decidedEntry({ id, by, at, text, source: optional(body.source, MAX.field) });
    item.comments.push(comment);
    if (asked.found)
      recordAnswer(state, asked.found, {
        id,
        by,
        at,
        answer: text,
        source: comment.source ?? "the decision recorded on the item",
        decision: false,
      });
    touch(state, item, at, by, `Decided: ${relayText(text)}`);
    const closed = asked.found
      ? { id: asked.found.id, text: quoteShort(asked.found.entry.text) }
      : null;
    return {
      state,
      item,
      comment,
      settles: { closed, open: asked.open.filter((ask) => ask.id !== closed?.id) },
    };
  }
  if (op === "question-snooze") {
    // Rigo snoozes a question from the Needs you list until a time.
    if (isAgent(by)) return { error: "Only Rigo snoozes a question." };
    const question = item.comments.find((c) => c.id === body.question && c.kind === "question");
    if (!question || question.answer || question.withdrawnAt)
      return { error: "No open question like that on this item." };
    const until = Date.parse(String(body.until ?? ""));
    if (!Number.isFinite(until)) return { error: "until is a date and time" };
    question.snoozedUntil = new Date(until).toISOString();
    touch(state, item, at, by);
    return { state, item, comment: question };
  }
  if (op === "withdraw-question") {
    // The agent takes back a question the chat settled (#6, stale asks), until Rigo answers it.
    // The card stays, marked withdrawn, out of the open count.
    if (!isAgent(by)) return { error: "Only the agent takes back its questions." };
    const key = String(body.question ?? "").trim();
    const open = item.comments.filter((c) => c.kind === "question");
    const exact = open.find((c) => c.id === key);
    const matches = exact
      ? [exact]
      : key.length >= 4
        ? open.filter((c) => c.id.startsWith(key))
        : [];
    if (matches.length !== 1)
      return {
        error:
          matches.length > 1 ? ambiguousQuestion(key, matches) : "No such question on this item.",
      };
    const [question] = matches;
    if (question.answer) return { error: "Rigo already answered that question." };
    if (question.withdrawnAt) return { error: "That question was already withdrawn." };
    question.withdrawnAt = at;
    question.withdrawReason = optional(body.reason, MAX.field);
    settleStatus(item);
    touch(state, item, at, by);
    return { state, item, comment: question };
  }
  if (op === "flag") {
    // The agent names the flag it put the work behind; only Rigo approves a stage.
    const flag = { name: item.flag?.name ?? null, approved: item.flag?.approved ?? "dev" };
    if ("name" in body) {
      const name = body.name === null || body.name === "" ? null : String(body.name).trim();
      if (name !== null && !FLAG_NAME.test(name))
        return { error: "A flag name is lowercase letters, digits and dashes." };
      flag.name = name;
    }
    let what = null;
    if ("flagged" in body) {
      // An agent may put an item behind its flag (the safe direction); only Rigo turns one off.
      if (isAgent(by) && body.flagged !== true)
        return { error: "Only Rigo turns an item's release flag off." };
      item.flagged = body.flagged === true;
      // #91: who switched it off, so a legacy item (no flag at all) doesn't read as Rigo's.
      if (item.flagged) delete item.flagOffBy;
      else item.flagOffBy = { by, at };
      what = item.flagged
        ? "flag on: build it behind its release flag"
        : "flag off: no release flag";
    }
    if ("none" in body) {
      // #69: the dev thread names an item that can't sit behind a flag (schema, shared refactor);
      // it blocks every release batch until it passes or is reverted. null takes it back.
      // Taking back a mark that isn't there changed nothing yet answered done, so an item
      // with no flag at all stayed unflagged. Say so, and how to put it behind its flag.
      if (body.none === null && !item.unflaggable && item.flagged !== true && !("flagged" in body))
        return {
          error: `#${item.number} isn't marked as unable to sit behind a flag, so there is nothing to take back, and it still ships with no release flag. To say it ships behind its flag: items flag ${item.number} on.`,
        };
      const why = body.none === null ? null : clip(body.none, MAX.field);
      if (body.none !== null && !why)
        return {
          error: "Say why it can't sit behind a flag (a schema change, a shared refactor).",
        };
      if (why) item.unflaggable = { reason: why, at, by };
      else delete item.unflaggable;
      what = why ? `can't sit behind a flag: ${why}` : "back behind its flag";
    }
    if ("live" in body) {
      // Already live at a build (it went out before batches, or with another batch), untested.
      const build = body.live === null ? null : clip(body.live, MAX.field);
      if (body.live !== null && !build) return { error: "Name the live build it went out in." };
      if (build) item.live = { build, at, by };
      else delete item.live;
      what = build ? `already live at build ${build}` : "not live after all";
    }
    if ("reverted" in body) {
      // #69: its merge was reverted from the dev branch, so it no longer holds a batch back.
      if (body.reverted === true)
        item.reverted = {
          at,
          by,
          // #93: the revert commit on the dev branch the hub checked.
          ...(BUILD.test(String(body.revert ?? "")) ? { commit: String(body.revert) } : {}),
        };
      else delete item.reverted;
      what = body.reverted === true ? "merge reverted from the dev branch" : "merged again";
    }
    if ("stage" in body) {
      if (isAgent(by)) return { error: "Only Rigo approves a release stage." };
      if (!FLAG_STAGES.includes(body.stage))
        return { error: `stage is one of ${FLAG_STAGES.join(", ")}` };
      if (item.stashed && body.stage !== "dev")
        return { error: "Unstash the item before approving its release." };
      flag.approved = body.stage;
      flag.approvedAt = at;
      what = `release approved for ${body.stage}`;
    }
    item.flag = flag;
    touch(state, item, at, by, what);
    return { state, item };
  }
  if (op === "kind") {
    // #91: the dev thread says whether the item passes by Rigo's card (ui) or by its own recorded
    // check (plumbing). A helper never sets it.
    if (helper) return { error: "The dev thread sets an item's kind, not a helper." };
    if (!ITEM_KINDS.includes(body.kind)) return { error: `kind is ${ITEM_KINDS.join(" or ")}` };
    if (item.status === "done" && kindOf(item) !== body.kind)
      return { error: "That item already passed; reopen it before changing its kind." };
    const was = kindOf(item);
    item.kind = body.kind;
    // An agent check no longer applies to a ui item.
    if (body.kind === "ui" && standingCheck(item)) delete item.check;
    touch(state, item, at, by, was === body.kind ? null : `kind: ${body.kind}`);
    return { state, item };
  }
  if (op === "verify") {
    // #91: the dev thread records the check it ran on a plumbing item, which passes it; the auditor
    // looks at it afterwards.
    if (!isAgent(by)) return { error: "The dev thread records an agent check; Rigo tests cards." };
    if (helper)
      return {
        error:
          "A helper never records the agent check; it merges and leaves its note. The dev thread verifies.",
      };
    if (kindOf(item) !== "plumbing")
      return {
        error: `#${item.number} is a ui item: it passes by Rigo's test card. Set it plumbing first (items kind ${item.number} plumbing) if it has nothing a user sees.`,
      };
    // A newer build may be checked again until the auditor has ruled.
    if (item.status === "done" && !agentPassed(item)) return { error: "That item already passed." };
    const what = clip(body.text, MAX.field);
    if (!what) return { error: "Say what was checked." };
    const result = String(body.result ?? "")
      .trim()
      .slice(0, MAX.text);
    if (!result) return { error: "A check needs its command and output (--result)." };
    const build = String(body.build ?? "").trim();
    if (!BUILD.test(build)) return { error: "A check names the commit it ran on (--build <sha>)." };
    item.check = { what, result, build, at, by, actor: actor ?? null, audit: null };
    unhold(item, "agent");
    delete item.passed;
    settleAgentCheck(item);
    item.comments.push({
      id,
      kind: "note",
      by,
      at,
      text: `Agent check at ${build}: ${what}\n${result}${agentPassed(item) ? "\nPassed on this check. The auditor looks at it afterwards and can send it back." : ""}`,
      images: [],
      via: "verify",
    });
    touch(state, item, at, by);
    return { state, item };
  }
  if (op === "progress") {
    if (!isAgent(by)) return { error: "Progress is the agent's report." };
    if (!PROGRESS_STAGES.includes(body.stage))
      return { error: `stage is one of ${PROGRESS_STAGES.join(", ")}` };
    const text = clip(body.text, MAX.field);
    // #98 gap 5: a reported merge names its commit, and the hub writes the merge note itself.
    const merge = handoffs && body.stage === "merged" ? progressMerge(text) : null;
    if (handoffs && body.stage === "merged" && !merge)
      return {
        error:
          'A merge names its commit: items progress <#n> merged "<sha>: <what changed, how to check it>".',
      };
    // A check-in can bring the item's three lines up to date in the same write.
    if ([body.asked, body.stands, body.next].some((line) => optional(line, MAX.field))) {
      const known = { next: item.forYou?.next, answer: item.forYou?.answer };
      const brief = briefOf(item, { ...known, ...withoutEmpty(body) }, { at, by });
      if (!brief) return { error: "Say what Rigo does next (--next)." };
      item.forYou = brief;
    }
    // #98 gap 6: the dev thread names each sharing helper's part ("<helper chat>: <part>").
    const part = handoffs && body.stage === "helper" && !helper ? helperPart(text) : null;
    if (part) {
      noteSharedHelper(item, part.thread, at);
      item.helpers.find((entry) => entry.thread === part.thread).part = part.part;
    }
    item.progress = { stage: body.stage, text, at };
    if (item.status === "added" || item.status === "sorted" || isHeld(item)) unhold(item, "agent");
    if (text)
      item.comments.push({ id, kind: "note", by, at, text: `${body.stage}: ${text}`, images: [] });
    if (merge) noteMerge(item, merge.sha, actor ?? null, at);
    let mergeNote = null;
    if (merge && !hasMergeNote(item, merge.sha)) {
      mergeNote = {
        id: `${id}-merge`,
        kind: "note",
        by,
        at,
        text: mergeNoteText(merge.sha, merge.rest),
        images: [],
        via: "hub",
      };
      item.comments.push(mergeNote);
    }
    touch(state, item, at, by);
    return { state, item, ...(mergeNote ? { comment: mergeNote, mergeNote: true } : {}) };
  }
  if (op === "block") {
    // The agent or a helper raises something it can't settle alone; `clear` takes it down.
    if (!isAgent(by)) return { error: "Only the agent raises a block." };
    if (body.clear === true) {
      delete item.blocked;
      touch(state, item, at, by);
      return { state, item };
    }
    if (!BLOCK_KINDS.includes(body.kind))
      return { error: `kind is one of ${BLOCK_KINDS.join(", ")}` };
    const text = clip(body.text, MAX.field);
    if (!text) return { error: "Say what you need." };
    // Entry rules: a status is History; a question or approval carries its choices and pick.
    if (body.type === INFO_TYPE) return infoNote(state, item, { id, by, at, text });
    const ruled = body.kind === "question" || body.kind === "approval" ? entryFields(body) : null;
    if (ruled?.error) return { error: ruled.error };
    const options = Array.isArray(ruled?.options ?? body.options)
      ? (ruled?.options ?? body.options)
          .map((option) => clip(option, MAX.field))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    if (body.where !== undefined && body.where !== null && !BLOCK_WHERE.includes(body.where))
      return { error: `where is one of ${BLOCK_WHERE.join(", ")}` };
    // #74: helpers never deploy, so they never ask Rigo to approve one.
    if (helper && body.kind === "approval" && DEPLOY_WORDS.test(`${text} ${options.join(" ")}`))
      return {
        error:
          "A helper never deploys or releases, so it never asks to approve one. Merge into the dev branch and report; the dev thread runs the release.",
      };
    // What was raised says its type, and can say why and what the agent recommends.
    const typed = needFields(body);
    if (typed.error) return { error: typed.error };
    item.blocked = {
      kind: body.kind,
      text,
      at,
      answeredAt: null,
      options,
      ...typed,
      ...cardContext(body),
      ...checklist,
    };
    if (ruled)
      Object.assign(item.blocked, {
        choices: ruled.choices,
        rec: ruled.rec,
        changes: ruled.changes,
      });
    if (!ruled && body.changes) item.blocked.changes = clip(body.changes, 300);
    if (body.where) item.blocked.where = body.where;
    // #74: a helper's question goes to its dev thread first; Rigo sees it once escalated.
    if (helper && body.kind === "question" && !role) item.blocked.routed = actor;
    if (isHeld(item)) unhold(item, "agent");
    item.comments.push({ id, kind: "note", by, at, text: `${body.kind}: ${text}`, images: [] });
    touch(state, item, at, by);
    return { state, item };
  }
  if (op === "stall-ack") {
    // #68: Rigo saw the Stalled flag: dismisses it for this stall, or snoozes it until a time.
    if (isAgent(by)) return { error: "Only Rigo dismisses a stalled flag." };
    if (body.until !== undefined) {
      const until = Date.parse(String(body.until ?? ""));
      if (!Number.isFinite(until)) return { error: "until is a date and time" };
      item.stallSnoozedUntil = new Date(until).toISOString();
    } else item.stallAckedAt = at;
    return { state, item };
  }
  if (op === "block-answer" || op === "snooze") {
    // Rigo answers what was raised from the Needs you list (a choice, a reply, or "got it"), or
    // snoozes it until a time; a snoozed alert leaves the list until then.
    if (isAgent(by)) return { error: "Only Rigo answers or snoozes what was raised." };
    if (!item.blocked || item.blocked.answeredAt)
      return { error: "Nothing is raised on that item." };
    if (op === "snooze") {
      const until = Date.parse(String(body.until ?? ""));
      if (!Number.isFinite(until)) return { error: "until is a date and time" };
      item.blocked = { ...item.blocked, snoozedUntil: new Date(until).toISOString() };
      touch(state, item, at, by);
      return { state, item };
    }
    const answer = clip(body.answer, MAX.field) || "got it";
    item.comments.push({
      id,
      kind: "note",
      by,
      at,
      text: `Re: ${item.blocked.text}\n${answer}`,
      images: [],
      via: "block-answer",
    });
    // #75: his answer to a question or an approval is a decision; "got it" only acknowledges.
    const decision =
      (item.blocked.kind === "question" || item.blocked.kind === "approval") &&
      answer.toLowerCase() !== "got it" &&
      !isSkip(answer, item.blocked.options);
    if (decision)
      item.comments.push(
        decidedEntry({
          id: `${id}-d`,
          by,
          at,
          text: `${firstLine(item.blocked.text)} → ${answer}`,
          source: `his answer to the ${item.blocked.kind} raised on this item`,
        }),
      );
    touch(
      state,
      item,
      at,
      by,
      decision
        ? `Decided: "${quoteShort(item.blocked.text)}" → ${relayText(answer)}`
        : `answered what you raised ("${quoteShort(item.blocked.text)}"): ${relayText(answer)}`,
    );
    return { state, item };
  }
  if (op === "not-phone" && body.test !== undefined) {
    // #8: "Remind me at my computer" on a check that needs one; it stays in Ready to test.
    if (isAgent(by)) return { error: "Only Rigo says what he can't do from his phone." };
    const found = findTest(item, body.test);
    if (found.error) return { error: found.error };
    if (body.on !== false) found.test.notPhoneAt = at;
    else delete found.test.notPhoneAt;
    return { state, item, comment: found.test };
  }
  if (op === "not-phone") {
    // Rigo can't do this from his phone (#2): it leaves the phone's Answer tab and waits for him at
    // a computer. On what was raised, or on one question card (`question`). `on: false` undoes it.
    // Not news for the agent: it keeps waiting either way.
    if (isAgent(by)) return { error: "Only Rigo says what he can't do from his phone." };
    const on = body.on !== false;
    if (body.question !== undefined) {
      const question = item.comments.find((c) => c.id === body.question && c.kind === "question");
      if (!question) return { error: "No such question on this item." };
      if (on) question.notPhoneAt = at;
      else delete question.notPhoneAt;
      return { state, item, comment: question };
    }
    if (!item.blocked || item.blocked.answeredAt)
      return { error: "Nothing is raised on that item." };
    item.blocked = { ...item.blocked };
    if (on) item.blocked.notPhoneAt = at;
    else delete item.blocked.notPhoneAt;
    return { state, item };
  }
  if (op === "review-done") {
    // a mockup or sheet was marked (or the agent took it back): it leaves the review queue.
    const key = String(body.review ?? "").trim();
    const cards = item.comments.filter((c) => c.kind === "review");
    const prefixed = key.length >= 4 ? cards.filter((c) => c.id.startsWith(key)) : [];
    const card = cards.find((c) => c.id === key) ?? (prefixed.length === 1 ? prefixed[0] : null);
    if (!card) return { error: "No such review card on this item." };
    if (card.doneAt) return { state, item, comment: card };
    card.doneAt = at;
    card.doneBy = by;
    const reason = optional(body.reason, MAX.field);
    if (reason) card.doneReason = reason;
    touch(state, item, at, by);
    return { state, item, comment: card };
  }
  if (op === "replace-test" || op === "withdraw-test") {
    // The agent fixes or takes back a check it posted, until Rigo has tested it. The old wording
    // is kept on the card (`history`); a withdrawn card stays, struck through, out of the count.
    if (!isAgent(by)) return { error: "Only the agent changes the checks it posted." };
    const found = findTest(item, body.test);
    if (found.error) return { error: found.error };
    const { test } = found;
    if (test.withdrawnAt) return { error: "That check was already withdrawn." };
    if (hasResult(item, test))
      return { error: "Rigo already tested that check; post a new one instead." };
    if (op === "withdraw-test") {
      test.withdrawnAt = at;
      test.withdrawReason = optional(body.reason, MAX.field);
    } else {
      const text = "text" in body ? clip(body.text, MAX.text) : test.text;
      if (!text) return { error: "A test card needs what to check." };
      const target = testTarget(state, item, body, test, productionHosts, testHosts);
      if (target.error) return { error: target.error };
      const where = BLOCK_WHERE.includes(body.where) ? body.where : test.where;
      const judge = "judge" in body ? body.judge : test.judge;
      const gap = reviewGap(item, { text, judge });
      if (gap) return { error: gap };
      // An older check says nothing about the new version: its record and picture go to history.
      const pictures =
        "images" in body || body.check || test.check ? images(body.images) : (test.images ?? []);
      const checked = cardCheck(body, {
        preview: target.preview,
        where,
        pictures,
        at,
        repo: repo ?? state.app,
        rules: hubFlags.cardRules === true,
      });
      if (checked.error) return { error: checked.error };
      test.history = [
        ...(test.history ?? []),
        {
          at: test.editedAt ?? test.at,
          text: test.text,
          pass: test.pass ?? null,
          build: test.build ?? null,
          preview: test.preview ?? null,
          ...(test.images?.length ? { images: test.images } : {}),
          ...(test.check ? { check: test.check } : {}),
        },
      ].slice(-10);
      test.text = text;
      test.judge = clip(String(judge).trim(), 200);
      if ("cantShow" in body) test.cantShow = optional(body.cantShow, MAX.field);
      test.images = pictures;
      if (where) test.where = where;
      setCardCheck(test, checked);
      test.build = target.build;
      test.preview = target.preview;
      setPostRelease(test, productionHosts, testHosts);
      if ("pass" in body) test.pass = optional(body.pass, MAX.field);
      const unexplained =
        hubFlags.askContextRules === true
          ? contextGap({ ...test, ...cardContext(body), changes: body.changes ?? test.changes })
          : null;
      if (unexplained) return { error: unexplained };
      Object.assign(test, cardContext(body));
      if (body.changes) test.changes = clip(body.changes, 300);
      withWhere(test, whereItSits(item, state.items));
      test.editedAt = at;
    }
    settleStatus(item);
    touch(state, item, at, by);
    return { state, item, comment: test };
  }
  if (op === "handback") {
    // Rigo has nothing more on this item for now: it leaves Needs you and goes to the agent.
    if (isAgent(by)) return { error: "Only Rigo hands an item back." };
    item.handedBackAt = at;
    if (item.status !== "done") unhold(item, "agent");
    touch(
      state,
      item,
      at,
      by,
      "back to you: Rigo is done reviewing this for now. Act on his results and notes; the checks he didn't test are parked, so post new or replaced cards when there's something for him to look at",
    );
    return { state, item };
  }
  if (op === "foryou") {
    // #9: the agent's short "For you" box on the card: its answer to Rigo's latest note and the
    // one or two plain lines on what he does next. Not history; replaced each time it is set.
    if (!isAgent(by)) return { error: "Only the agent sets the For you box." };
    if (body.clear === true) {
      delete item.forYou;
      touch(state, item, at, by);
      return { state, item };
    }
    const brief = briefOf(item, body, { at, by });
    if (!brief) return { error: "Say what Rigo does next (--next)." };
    item.forYou = brief;
    touch(state, item, at, by);
    return { state, item };
  }
  if (op === "seen") {
    // Rigo opened the item: the agent's replies so far are read. Not a change for the agent.
    if (isAgent(by)) return { error: "Only Rigo marks agent replies read." };
    item.rigoSeenAt = at;
    return { state, item };
  }
  if (op === "pin" || op === "stash") {
    if (isAgent(by)) return { error: "Only Rigo pins or stashes an item." };
    const on = body.on !== false;
    if (op === "pin") item.pinned = on;
    else {
      item.stashed = on;
      // A stashed item can't ship by accident: its release goes back to Dev.
      if (on) {
        item.pinned = false;
        if (item.flag) item.flag = { ...item.flag, approved: "dev", approvedAt: at };
      }
    }
    touch(
      state,
      item,
      at,
      by,
      op === "pin" ? (on ? "pinned" : "unpinned") : on ? "stashed" : "unstashed",
    );
    return { state, item };
  }
  return {
    error:
      "op is create, message, update, status, comment, result, answer, flag, pin, stash, remove, mode, later, handover, progress, block, seen, handback, block-answer, snooze, stall-ack, not-phone, replace-test, withdraw-test or withdraw-question, escalate, decided, foryou, kind, verify, deploy-*, release-*, ask-general, chat-asks, chat-ask-answer, chat-ask-snooze or chat-ask-clear",
  };
}

/**
 * #91: the auditor's confirm or dispute on a plumbing item's agent check. Confirm is only recorded
 * on an item its check already passed; otherwise it passes the item. Dispute takes the
 * pass away and sends it back to the dev thread as a wake.
 * Body: { item, outcome: confirm|dispute, text }. Returns { state, item } or { error }.
 */
export function auditCheck(current, body, { at, id, auditor, rules = false, handoffs = false }) {
  if (!auditor) return { error: "Only the auditor confirms or disputes a check." };
  const state = structuredClone(current ?? emptyItems());
  state.items ??= [];
  const item = findItem(state, body?.item);
  if (!item) return { error: `No work item ${body?.item ?? ""} in that chat.` };
  const outcome =
    body?.outcome === "confirm" ? "confirmed" : body?.outcome === "dispute" ? "disputed" : null;
  if (!outcome) return { error: "outcome is confirm or dispute" };
  const check = standingCheck(item);
  const passedBefore = agentPassed(item);
  if (!check) return { error: `#${item.number} has no agent check awaiting audit.` };
  // #93: never its own chat's check.
  if (rules && check.actor && check.actor === auditor)
    return { error: "Refused: the auditor never confirms or disputes its own chat's check." };
  // #98 gap 2: a verdict counts only for the build it re-checked, the item's current check.
  if (handoffs) {
    const wrongBuild = verdictBuildError(item, body?.build);
    if (wrongBuild) return { error: wrongBuild };
  }
  const text = clip(body?.text, MAX.field);
  if (!text)
    return {
      error:
        outcome === "confirmed" ? "Say what you re-checked." : "Say why the check doesn't hold.",
    };
  // #98: a dispute names only the helper whose merge the check is about.
  const builtBy = handoffs ? mergeHelperFor(item, check) : null;
  item.check = {
    ...check,
    audit: { outcome, text, at, auditor, ...(builtBy ? { helper: builtBy } : {}) },
  };
  if (outcome === "confirmed" && !passedBefore) {
    unhold(item, "done");
    delete item.wontDo;
    item.passed = { by: "auditor-confirmed", at, build: check.build };
  } else if (outcome === "disputed") {
    unhold(item, "agent");
    delete item.passed;
  }
  const shipping = outcome === "disputed" ? shippingLine(state, item) : null;
  item.comments.push({
    id,
    kind: "note",
    by: "agent",
    at,
    text:
      outcome === "confirmed"
        ? `Auditor confirmed${passedBefore ? " the agent check" : " (passed, auditor-confirmed)"}: ${text}\nThe agent check at ${check.build}: ${check.what}`
        : `Auditor disputed the agent check at ${check.build}: ${text}`,
    images: [],
    via: "audit",
  });
  if (outcome === "disputed")
    queueWake(state, {
      id: `fleet-wake:audit-${item.id}-${id}`,
      at,
      mode: "queue",
      kind: "audit-dispute",
      text: [
        `[Hub] The auditor disputed the agent check on #${item.number} ${item.title}.`,
        `Your check (at ${check.build}): ${check.what}`,
        `Why it doesn't hold: ${relayText(text)}`,
        ...(shipping ? [shipping] : []),
        `Fix what it names, run the check again, then record it: node ~/.claude/skills/dev-desk/desk.mjs items verify ${item.number} "<what was checked>" --result "<command and its output>" --build <sha>`,
        // #98: a helper built it: the fix goes back to that same helper, like a failed card.
        ...(builtBy
          ? [
              `A helper built it (chat ${builtBy}): send it node ~/.claude/skills/dev-desk/desk.mjs items brief ${item.number} --fix as a follow-up (t3_thread_send), then verify the new build; the standing auditor re-checks that build.`,
            ]
          : []),
      ].join("\n"),
    });
  else if (!passedBefore)
    // A confirmed check passes the item, and nothing told the dev thread, which watches
    // the release. One quiet wake, like a passed card's.
    queueWake(state, {
      id: `fleet-wake:audit-${item.id}-${id}`,
      at,
      mode: "queue",
      kind: "audit-confirmed",
      text: `[Hub] The auditor confirmed the agent check on #${item.number} ${item.title}: it passed. It joins the next release by itself.`,
    });
  state.version = (state.version ?? 0) + 1;
  item.updatedAt = at;
  item.updatedBy = "auditor";
  if (passedBefore) settleReleases(state, at);
  else if (outcome === "confirmed") autoRelease(state, at);
  return { state, item };
}

/** For a disputed item: what becomes of the release it is live in or was cut into, or null. */
function shippingLine(state, item) {
  if (item.deployedAt || item.live)
    return "It is already live: this is follow-up work, and the release that shipped it stands.";
  const cut = (state.batches ?? []).findLast(
    (batch) => batch.status === "approved" && disputedAfterCut(batch, item),
  );
  return cut
    ? `Release ${cut.number} was already cut with it, so it still ships there. If that isn't safe, stop the release (items release withdraw ${cut.number}, or end its deploy as failed).`
    : null;
}

/** #91: whether Rigo switched the item's release flag off: on the item, or in its log. */
function flagOffByRigo(state, item) {
  if (item.flagOffBy && !isAgent(item.flagOffBy.by)) return true;
  return (state?.activity ?? []).some(
    (entry) =>
      entry.op === "flag" &&
      entry.item === item.number &&
      entry.what === "flag off" &&
      (entry.stamp ? entry.stamp.actor === "rigo" : !isAgent(entry.by) && entry.by !== "hub"),
  );
}

/**
 * #91: why an item ships with no release flag: "unflaggable" (named by the dev thread), "rigo"
 * (he switched it off), "legacy" (made before flags existed, #69), or null (behind its flag).
 */
export function flagOffReason(state, item) {
  if (item.unflaggable) return "unflaggable";
  if (item.flagged === true) return null;
  return flagOffByRigo(state, item) ? "rigo" : "legacy";
}

/** Rigo's changes to an item the agent hasn't read yet, oldest first. */
export function unreadChanges(item, agentSeen) {
  return (item.changes ?? []).filter((change) => change.version > (agentSeen ?? 0));
}

/**
 * The agent read the list. In Later mode it has read only what Rigo handed over; the rest stays
 * saved (and unread) until he does. Returns whether anything changed.
 */
export function markAgentRead(state, at = new Date().toISOString()) {
  if (!state) return false;
  const later = modeOf(state.mode) === "later";
  let changed = false;
  for (const item of withAsks(state)) {
    if (later && !item.handedAt) {
      // Keep this item's saved feedback unread; pin its seen mark so the chat-wide one can move.
      if (item.agentSeen === undefined) item.agentSeen = state.agentSeen ?? 0;
      continue;
    }
    if (item.agentSeen !== state.version || item.handedAt) changed = true;
    if (unreadChanges(item, seenOf(state, item)).length > 0) item.pickedUpAt = at;
    item.agentSeen = state.version;
    delete item.handedAt;
  }
  if ((state.agentSeen ?? 0) !== state.version) changed = true;
  state.agentSeen = state.version;
  // A change wake not collected yet is about what the agent just read: don't deliver it after.
  const read = (wake) => wake?.kind === "changes" && wake.version <= state.agentSeen;
  if (state.phoneWakes?.some(read)) {
    state.phoneWakes = state.phoneWakes.filter((wake) => !read(wake));
    changed = true;
  }
  if (read(state.wake)) {
    delete state.wake;
    changed = true;
  }
  return changed;
}

/** The list view: each item with its summary, whether it ships flagged, and what's unread. */
/** Where Later's daily pickup runs when the browser never said (Rigo's office). */
export const DEFAULT_LATER_ZONE = "America/New_York";
/** How long Rigo's changes must sit still before the agent is woken, so a burst is one message. */
const WAKE_QUIET_MS = 10_000;

function validZone(zone) {
  if (typeof zone !== "string" || zone === "" || zone.length > 64) return false;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}

// How far `zone`'s wall clock is ahead of UTC at instant `ms`.
function zoneOffsetMs(zone, ms) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, Number(part.value)]),
  );
  const wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return wall - Math.floor(ms / 1000) * 1000;
}

/** Today's pickup slot (laterTime on today's date in Rigo's zone), as epoch ms. */
export function pickupSlot(laterTime, zone, nowMs) {
  const where = validZone(zone) ? zone : DEFAULT_LATER_ZONE;
  const [hours, minutes] = (LATER_TIME.test(laterTime ?? "") ? laterTime : DEFAULT_LATER_TIME)
    .split(":")
    .map(Number);
  const today = new Date(nowMs + zoneOffsetMs(where, nowMs));
  const wall = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
    hours,
    minutes,
  );
  return wall - zoneOffsetMs(where, wall - zoneOffsetMs(where, nowMs));
}

export const MODE_ASK = {
  handson:
    "Hands-on: work the top item yourself, here in the chat, and wait for Rigo's answer when you ask.",
  later:
    "Later: Rigo saved this feedback and is handing over only the items above; he may not be watching. Leave his other saved feedback alone until it's handed over. Plan these items, hand items (or groups of related items) to background helpers in their own worktrees (helpers merge into your dev branch; a small UI change on one screen you make yourself), skip items blocked on a question, refresh your preview and post the test cards on it, stop each at Test (never Done), and finish with one summary note on the top item. Deploy only a release batch Rigo approved.",
  realtime:
    "Realtime: Rigo keeps giving feedback while you work. Plan, post the plan on the items, hand each item (or group of related items) to a background helper in its own worktree (helpers merge into your dev branch; a small UI change on one screen you make yourself), and reply in a line or two so you're free for his next message. Refresh your preview after each merge and post the test cards on it; stop each at Test (never Done). Deploy only a release batch Rigo approved.",
};

/** The message that tells the chat's agent what Rigo changed (same words as the web's). */
export function itemsChangedMessage(items, mode) {
  const changed = items.filter((item) => item.unread.length > 0);
  if (changed.length === 0) return null;
  const lines = changed.map((item) =>
    item.general
      ? `- ${ASKS_TITLE} (questions not about one item, ref "asks"): ${item.unread.join("; ")}`
      : `- #${item.number} ${item.title}${item.stashed ? " (stashed)" : ""}: ${item.unread.join("; ")}`,
  );
  // #75: a decision is the record wherever Rigo made it; act on the item's Decided entries.
  const decided = changed.some((item) => item.unread.some((what) => what.startsWith("Decided: ")));
  return [
    "Rigo updated this chat's Work Items:",
    ...lines,
    "",
    ...(decided
      ? [
          "Decided entries are Rigo's decisions and the record: follow them over anything said in a chat, and pass them to any helper on the item.",
        ]
      : []),
    MODE_ASK[mode],
    "Read the list with `node ~/.claude/skills/dev-desk/desk.mjs items show`, then follow the Work Items loop in the dev-desk skill.",
  ].join("\n");
}

/**
 * Whether the hub should wake this chat's agent now: Rigo's changes have sat still for 10 s and
 * nobody told the agent (Hands-on, Realtime), or Later's daily pickup is due with feedback saved.
 */
export function wakeDue(state, nowMs) {
  if (!state?.items) return null;
  if (untoldDeploy(state)) return "deploy";
  const mode = modeOf(state.mode);
  // #50: feedback handed over (Send now, or anything sent from the phone) wakes the agent like
  // Realtime does; only what's still saved waits for the pickup.
  const handed = withAsks(state).some(
    (item) => item.handedAt && unreadChanges(item, seenOf(state, item)).length > 0,
  );
  if (mode === "later" && !handed) {
    const saved = withAsks(state).some(
      (item) => !item.handedAt && unreadChanges(item, seenOf(state, item)).length > 0,
    );
    if (!saved) return null;
    const slot = pickupSlot(state.laterTime, state.laterZone, nowMs);
    const ran = state.lastPickupAt && Date.parse(state.lastPickupAt) >= slot;
    return slot <= nowMs && !ran ? "pickup" : null;
  }
  const told = Math.max(state.agentSeen ?? 0, state.toldVersion ?? 0);
  if ((state.humanVersion ?? 0) <= told) return null;
  // Changes saved before the hub kept their time have waited long enough: wake for them now.
  if (!state.lastHumanAt) return "changes";
  const quietFor = nowMs - Date.parse(state.lastHumanAt);
  return quietFor >= WAKE_QUIET_MS ? "changes" : null;
}

/**
 * Re-applies the status rule to every open item (an item at Agent working or Your move whose
 * checks were settled under an older rule). Returns how many changed; the caller saves.
 */
export function resettleAll(workItems) {
  let changed = 0;
  for (const state of Object.values(workItems ?? {})) {
    for (const item of state?.items ?? []) {
      if (item.status !== "agent" && item.status !== "test") continue;
      const { status, check } = item;
      settleStatus(item);
      if (item.status !== status || item.check !== check) changed += 1;
    }
  }
  return changed;
}

/** What the agent is told when Rigo sends something from the phone (#8). */
export function phoneMessage(tell, text, item) {
  const lead =
    tell === "now"
      ? "Rigo, from his phone: stop at the next safe point (don't leave a half-done edit), do this now, then pick your work back up."
      : "Rigo, from his phone: do this next, after what you're on now.";
  return [
    lead,
    "",
    text,
    ...(item
      ? [
          "",
          `It's Work Item #${item.number} on this chat. Read it with \`node ~/.claude/skills/dev-desk/desk.mjs items show\` and follow the Work Items loop in the dev-desk skill.`,
        ]
      : []),
  ].join("\n");
}

/** The dev thread's wake when Rigo approves or declines one of its release batches. */
export const batchDecisionMessage = (batch) => releaseWords(null, decisionText(batch));
function decisionText(batch) {
  const items = (batch.items ?? []).map((number) => `#${number}`).join(", ");
  const what = `batch #${batch.number}${items ? ` (${items})` : ""}`;
  const why = batch.reason ? ` His reason: ${relayText(batch.reason)}` : "";
  return batch.status === "approved"
    ? `[Hub] Rigo approved release ${what}.${why}\nNext: cut it (items release cut ${batch.number}) and hand it to a release helper to deploy.`
    : `[Hub] Rigo declined release ${what}.${why}\nDon't deploy it. Fix what he named, then propose again.`;
}

/**
 * Queues a message for the chat's machine to collect (GET /fleet/wake). Phone messages keep
 * their own list, apart from the hub's single change wake, so neither replaces the other.
 */
export function tellAgent(state, text, tell, { at, id }) {
  queueWake(state, {
    id: `fleet-wake:phone-${id}`,
    text,
    at,
    mode: tell === "now" ? "steer" : "queue",
  });
}

/**
 * Each change is told once, so a change wake nobody collected joins the list before the next wake,
 * held past the cap. Any other pending wake (a deploy since cancelled, an ask reminder) is replaced.
 */
const pendingDeployWake = (state) =>
  (state.deploys ?? []).some(
    (deploy) => deploy.status === "requested" && state.wake?.id?.endsWith(`:deploy-${deploy.id}`),
  );

function keepPending(state) {
  // A Deploy press still waiting to start is kept too, so the next wake can't overwrite it.
  if (state.wake?.kind === "changes" || pendingDeployWake(state))
    state.phoneWakes = [...(state.phoneWakes ?? []), ...keepWakes([state.wake])];
}

/**
 * Does the wake on the chat's state: hands saved Later feedback over, writes the message as a
 * pending wake (`state.wake`, collected by the chat's machine) and records what the agent was
 * told. Returns the state, or null when nothing was due.
 */
export function planWake(state, threadId, at, role = null) {
  const nowMs = Date.parse(at);
  const due = wakeDue(state, nowMs);
  if (due === null) return null;
  let current = state;
  if (due === "deploy") {
    const deploy = untoldDeploy(current);
    deploy.toldAt = at;
    current.toldVersion = Math.max(current.toldVersion ?? 0, deploy.version);
    keepPending(current);
    current.wake = {
      id: `fleet-wake:${threadId}:deploy-${deploy.id}`,
      text: deployMessage(current, deploy),
      at,
      mode: deploy.urgency === "now" ? "steer" : "queue",
    };
    return current;
  }
  if (due === "pickup") {
    current = changeItems(state, { op: "handover" }, { at, by: "hub", id: "pickup" }).state;
  }
  const view = itemsView(current, role);
  const raw = new Map(withAsks(current).map((item) => [item.id, item]));
  // Each change is told once: a change already in an earlier wake isn't repeated, even when the
  // agent acted on that message without re-reading the list (backlog f8e2d365).
  const listed = view.asks ? [...view.items, view.asks] : view.items;
  const items = (
    view.mode === "later" ? listed.filter((item) => item.handedAt !== null) : listed
  ).map((item) => {
    const entry = raw.get(item.id);
    const since = Math.max(seenOf(current, entry), entry.toldThrough ?? 0);
    return { ...item, unread: unreadChanges(entry, since).map((change) => change.what) };
  });
  const text = itemsChangedMessage(items, view.mode);
  current.toldVersion = current.humanVersion;
  for (const item of items)
    if (item.unread.length > 0) raw.get(item.id).toldThrough = current.humanVersion;
  if (text !== null) {
    keepPending(current);
    current.wake = {
      id: `fleet-wake:${threadId}:${current.humanVersion}`,
      text,
      at,
      kind: "changes",
      version: current.humanVersion,
    };
  }
  return current;
}

// ── Deploys (#26): each chat's production pushes, asked for by Rigo and reported by the agent ──

const DEPLOY_URGENCIES = ["wait", "now"];
const MAX_DEPLOYS = 30;
const MAX_DEPLOY_STEPS = 40;
const openDeploy = (state) =>
  (state.deploys ?? []).find(
    (deploy) => deploy.status === "requested" || deploy.status === "running",
  ) ?? null;
const untoldDeploy = (state) => {
  const deploy = openDeploy(state);
  return deploy && !deploy.toldAt && (state.toldVersion ?? 0) < deploy.version ? deploy : null;
};
/** Done items whose work hasn't gone out in a deploy yet. */
export const waitingToDeploy = (state) =>
  (state.items ?? []).filter((item) => item.status === "done" && !item.deployedAt && !item.stashed);

/**
 * The hub's own press on a release Rigo would see nothing in (autoReady). The dev thread is
 * woken like for his press; no Needs you entry.
 */
function autoRelease(state, at) {
  const next = autoReady(state);
  if (!next) return null;
  const id = `auto-${next.number}-${Date.parse(at).toString(36)}`;
  const batch = takeNext(state, { next, carry: [] }, { at, id: `${id}-b`, by: "hub", auto: true });
  state.version = (state.version ?? 0) + 1;
  const deploy = {
    id,
    number: batch.number,
    urgency: "wait",
    status: "requested",
    requestedAt: at,
    requestedBy: "hub",
    auto: true,
    startedAt: null,
    finishedAt: null,
    toldAt: null,
    steps: [],
    items: [...batch.items],
    prs: [],
    summary: null,
    requestBatch: batch.id,
    version: state.version,
  };
  state.deploys = [...(state.deploys ?? []), deploy].slice(-MAX_DEPLOYS);
  return deploy;
}

/** What the agent is told when Rigo presses Deploy. */
export function deployMessage(state, deploy) {
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  const waiting = deploy.items.map((n) => byNumber.get(n)).filter(Boolean);
  const batch = (state.batches ?? []).find((entry) => entry.id === deploy.requestBatch);
  const desk = "node ~/.claude/skills/dev-desk/desk.mjs items deploy";
  const message = [
    deploy.auto
      ? "This release ships by itself (#209): every item is plumbing, checked by its agent and confirmed by the auditor, so it needs no press from Rigo. Finish what you're doing now, then deploy before starting anything new."
      : deploy.urgency === "now"
        ? "Rigo pressed Deploy now: pause what you're doing at the next safe point (don't leave a half-done edit), deploy, then pick your work back up."
        : "Rigo pressed Deploy when free: finish what you're doing now, then deploy before starting anything new.",
    ...(deploy.after
      ? [
          `He queued it while deploy #${deploy.after.number} ran. That one ${deploy.after.status === "done" ? "is live" : "failed: check the live app is healthy before you start this one"}; merge its release branch back into the dev branch first, so this batch is cut on top of what's live.`,
        ]
      : []),
    `${deploy.auto ? "The hub approved" : "Rigo's press approved"} release batch #${batch?.number ?? "?"}${batch ? ` (id ${batch.id})` : ""}: ${waiting.map((item) => `#${item.number} ${item.title}`).join("; ") || "no items"}. Deploy exactly that batch from its release branch: \`node ~/.claude/skills/dev-desk/desk.mjs items release cut ${batch?.number ?? "<batch #>"}\` cuts it from the dev branch at one commit with only this batch's flags on; run the release from a checkout of that branch, so the dev branch keeps taking merges.`,
    `To stay free, hand it to a release helper (#84): after the cut, start a background child with exactly \`node ~/.claude/skills/dev-desk/desk.mjs items brief release ${batch?.number ?? "<batch #>"}\`, then \`node ~/.claude/skills/dev-desk/desk.mjs items release hand ${batch?.number ?? "<batch #>"} --helper <its thread id>\`; it runs steps 1-3 and the hub tells you when it's live. Or run them yourself:`,
    "",
    `1. \`${desk} start\` (the Work Items page shows the deploy running). Release scripts take the batch id (\`--batch <id>\`).`,
    "2. Follow this repo's release steps (its CLAUDE.md / your notes). After each step: " +
      `\`${desk} step "<what just happened>"\`.`,
    `3. When it's live: \`${desk} done "<one line: what went out>" [--pr <url>]...\` (marks the batch's items as deployed). If it fails: \`${desk} failed "<why>"\` and say what you need.`,
    `4. After it's live, on the dev branch: merge the release branch back in (with any fix made on it), then remove the shipped flags in one cleanup commit (\`node ~/.claude/skills/dev-desk/desk.mjs items release cleanup ${batch?.number ?? "<batch #>"}\` lists them).`,
    (deploy.auto
      ? "This needs no go-ahead from Rigo: go live without asking. "
      : "Pressing Deploy is Rigo's go-ahead for this batch: go live without asking again. ") +
      `Only a critical change (a migration or production data; login, permissions or security; secrets, hosting or cost; a failing or skipped check) waits: \`${desk} wait "<why>" --item <#n>\`. ` +
      `If the app doesn't come up, put the last good release back, then \`${desk} rollback "<what happened>"\`.`,
    ...(batch?.rolling
      ? [
          "A release you record as failed or rolled back ends there: its items wait for Rigo's next press. So put the last good release back before you record it, and fix a build break on the release branch (items release fix) while the deploy is still running.",
        ]
      : []),
  ].join("\n");
  return releaseWords(state, message);
}

const MAX_CHAT_ASKS = 20;

/** A chat's asks held to MAX_CHAT_ASKS, oldest answered dropped first; an open one never. */
function trimChatAsks(asks) {
  let extra = asks.length - MAX_CHAT_ASKS;
  if (extra <= 0) return asks;
  return asks.filter((ask) => !(ask.answeredAt && extra-- > 0));
}
export const ALLOW = "Allow";
export const DECLINE = "Decline";

/** #93: a deploy held for Rigo's go-ahead whose approval he hasn't answered yet. */
function unansweredWait(state, deploy) {
  if (!deploy?.waitingFor) return false;
  const item = (state.items ?? []).find((entry) => entry.number === deploy.waitingFor.item);
  return !item?.blocked?.answeredAt;
}

/** An agent's new question or approval's words, or null for any other op. */
function askedTexts(body) {
  const op = body?.op;
  const asking =
    (op === "comment" && body.kind === "question") ||
    (op === "block" && (body.kind === "question" || body.kind === "approval") && !body.clear) ||
    (op === "ask-general" && body.fromChat !== true) ||
    op === "reask";
  if (!asking || body.type === INFO_TYPE) return null;
  const options = Array.isArray(body.options) ? body.options : [];
  const questions = Array.isArray(body.questions) ? body.questions : [];
  const steps = Array.isArray(body.steps) ? body.steps : [];
  return [
    body.text,
    body.why,
    body.changes,
    ...options,
    ...questions,
    ...steps.flatMap((step) => [step?.text, step?.url]),
  ];
}

/** What an agent's new question or approval names without its link (linkGap), or null. */
function namedLinkGap(state, body, repo) {
  const texts = askedTexts(body);
  return texts ? linkGap(texts, { repo, items: itemNumbers(state) }) : null;
}

/** Why an agent's new question asks Rigo to merge or review a PR (prAskGap), or null. */
function prAskGapOf(body) {
  const texts = askedTexts(body);
  return texts ? prAskGap(texts) : null;
}

/** Why an agent's new question only asks Rigo to confirm what is settled (confirmAskGap), or null. */
function confirmGapOf(state, body, { at, rigoSpokeAt }) {
  if (!askedTexts(body) || body.op === "reask") return null;
  const item = body.op === "ask-general" ? (state.generalAsks ?? null) : findItem(state, body.item);
  const passed = Boolean(item && !item.general && checkPassed(item));
  return confirmAskGap(body.text, { item, rigoSpokeAt, at, passed });
}

/** This chat's Work Item numbers (what "item #n" in a question may name). */
const itemNumbers = (state) => (state.items ?? []).map((item) => item.number);

/**
 * The links the hub built for a question it let through without them (namedLinks: a commit, a PR
 * or an issue it can link from the repo) and the items it names, put on the entry it filed, so
 * Needs you and the phone show them.
 */
function addBuiltLinks(state, body, { id, at, repo = null }) {
  const texts = askedTexts(body);
  if (!texts) return;
  const { built, items } = namedLinks(texts, { repo, items: itemNumbers(state) });
  if (built.length === 0 && items.length === 0) return;
  for (const entry of filedEntries(state, body, { id, at }).entries) {
    if (!entry) continue;
    if (built.length) entry.links = built;
    if (items.length) entry.itemRefs = items;
  }
}

/** The item and the entries this write filed (a question, a block, a review, a rewrite). */
function filedEntries(state, body, { id, at }) {
  if (body.op === "reask") {
    const found = findEntry(state, body.entry);
    return { item: found?.item ?? null, entries: [found?.entry] };
  }
  const item = body.op === "ask-general" ? state.generalAsks : findItem(state, body.item);
  const entries =
    body.op === "block"
      ? [item?.blocked?.at === at ? item.blocked : null]
      : (item?.comments ?? []).filter(
          (comment) => comment.id === id || String(comment.id).startsWith(`${id}-`),
        );
  return { item, entries };
}

/** A Front-end proposal's background: where the new item would sit, then what led to it. */
function proposalBackground(state, body) {
  const planned = {
    number: state.nextNumber,
    title: clip(body.title, MAX.title),
    details: body.details,
  };
  const entry = cardContext(body);
  withWhere(entry, whereItSits(planned, state.items));
  return entry.background;
}

/** The hub's own context line on what an agent filed for Rigo: where it sits. */
function addWhere(state, body, { id, at }) {
  const { item, entries } = filedEntries(state, body, { id, at });
  const where = whereItSits(item, state.items, { general: body.op === "ask-general" });
  for (const entry of entries) if (entry) withWhere(entry, where);
}

/**
 * #93: an op an agent may run only with Rigo's OK. It waits as an Allow / Decline ask on his
 * Needs you list (a chat ask carrying the op); it runs, as his, when he taps Allow.
 */
function askRigoFirst(state, body, { at, id, actor, item, proof, repo, background = null }) {
  state.chatAsks ??= [];
  const pendingBody =
    body.op === "auditor-request" ? { ...body, thread: actor ?? body.thread } : { ...body };
  delete pendingBody.by;
  delete pendingBody.why;
  delete pendingBody.rec;
  delete pendingBody.background;
  const fields = allowFields(body, { item, proof, repo, items: itemNumbers(state) });
  if (fields.error) return { error: fields.error };
  const same = openChatAsks(state).find(
    (entry) => entry.pending && JSON.stringify(entry.pending.body) === JSON.stringify(pendingBody),
  );
  // Asked again with its reason: the open ask is rewritten in place (same entry, his list keeps it).
  if (same) {
    Object.assign(same, {
      editedAt: at,
      text: fields.text,
      why: fields.why,
      rec: fields.rec,
      choices: fields.choices,
      changes: fields.changes,
      links: fields.links,
      ...(fields.item ? { item: fields.item } : {}),
    });
    touch(state, null, at, "agent");
    return { state, pending: same };
  }
  const entry = {
    id,
    text: fields.text,
    at,
    answeredAt: null,
    options: [ALLOW, DECLINE],
    pending: { body: pendingBody, actor: actor ?? null, at },
    why: fields.why,
    rec: fields.rec,
    choices: fields.choices,
    changes: fields.changes,
    links: fields.links,
    ...(fields.item ? { item: fields.item } : {}),
    ...(background ? { background } : {}),
  };
  state.chatAsks = trimChatAsks([...state.chatAsks, entry]);
  touch(state, null, at, "agent");
  return { state, pending: entry };
}

/** #93: Rigo's Allow runs the waiting op as his; Decline (or a dismiss) drops it. */
function answerPending(state, ask, body, context) {
  const { at, by, id } = context;
  const answer = clip(body.answer, MAX.field) || "got it";
  const allowed = answer.toLowerCase() === ALLOW.toLowerCase();
  const what = ask.text.split("\n")[0].replace(/^Allow\? /, "");
  if (!allowed) {
    ask.answeredAt = at;
    ask.answer = answer;
    tellAgent(state, `Rigo declined: ${what}. Don't do it.`, "next", { at, id });
    touch(state, null, at, by);
    return { state };
  }
  const result = changeItems(state, ask.pending.body, {
    ...context,
    actor: ask.pending.actor,
    id: `${id}-ok`,
    role: "rigo",
  });
  if (result.error) return { error: `Allowed, but it can't run now: ${result.error}` };
  const done = result.state.chatAsks.find((entry) => entry.id === ask.id);
  done.answeredAt = at;
  done.answer = ALLOW;
  tellAgent(result.state, `Rigo allowed it, and the hub did it: ${what}.`, "next", { at, id });
  touch(result.state, null, at, by);
  return result;
}

/** Questions a chat left in its reply that still wait on Rigo (#54): not answered or cleared. */
export const openChatAsks = (state) => (state?.chatAsks ?? []).filter((ask) => !ask.answeredAt);

/**
 * #54: questions an agent asked Rigo only in its chat reply. The end-of-turn hook reports them
 * (`chat-asks`); they show on his Needs you list as "From chat" until he answers or dismisses
 * them (the answer goes to the chat) or the agent clears them (filed properly, or settled).
 */
function changeChatAsks(state, body, context) {
  const { at, by, id } = context;
  const op = body.op;
  state.chatAsks ??= [];
  if (op === "chat-asks") {
    if (!isAgent(by))
      return { error: "Only the agent's end-of-turn check reports chat questions." };
    const questions = Array.isArray(body.questions)
      ? body.questions
          .map((text) => clip(text, MAX.field))
          .filter(Boolean)
          .slice(0, 10)
      : [];
    const open = new Set(openChatAsks(state).map((ask) => ask.text));
    const asked = openAsksOf(state);
    const added = questions
      .filter((text) => !open.has(text) && !asked.some((ask) => sameQuestion(ask.entry.text, text)))
      // Nothing Rigo already answered or decided, nor a filed question in other words.
      .filter((text) => !settledAlready(text, state, at))
      .map((text, index) => ({ id: `${id}-${index}`, text, at, answeredAt: null }));
    if (added.length === 0) return { state };
    state.chatAsks = trimChatAsks([...state.chatAsks, ...added]);
    touch(state, null, at, by);
    return { state };
  }
  const ask = state.chatAsks.find((entry) => entry.id === body.chatAsk);
  if (!ask || ask.answeredAt) return { error: "No such open question from the chat." };
  if (op === "chat-ask-clear") {
    if (!isAgent(by)) return { error: "Only the agent clears its chat questions." };
    ask.answeredAt = at;
    ask.answer = null;
    touch(state, null, at, by);
    return { state };
  }
  if (isAgent(by)) return { error: "Only Rigo answers or snoozes a chat question." };
  if (op === "chat-ask-snooze") {
    const until = Date.parse(String(body.until ?? ""));
    if (!Number.isFinite(until)) return { error: "until is a date and time" };
    ask.snoozedUntil = new Date(until).toISOString();
    touch(state, null, at, by);
    return { state };
  }
  if (op === "chat-ask-answer" && ask.pending) return answerPending(state, ask, body, context);
  if (op === "chat-ask-answer") {
    const answer = clip(body.answer, MAX.field) || "got it";
    ask.answeredAt = at;
    ask.answer = answer;
    if (answer !== "got it")
      tellAgent(
        state,
        `Rigo answered your question "${quoteShort(ask.text)}": ${relayText(answer)}`,
        "next",
        {
          at,
          id,
        },
      );
    touch(state, null, at, by);
    return { state };
  }
  return { error: "op is chat-asks, chat-ask-answer, chat-ask-snooze or chat-ask-clear" };
}

/**
 * #84: the dev thread's wake when its release helper reports the batch live: what went out, each
 * item with the commit it merged at, and the dev thread's follow-up (merge back, flag cleanup).
 */
export function deployedWake(state, deploy, batch, { at, id, actor }) {
  const later = (deploy.followUps ?? []).map((entry) => entry.machine);
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  const numbers = batch?.items ?? deploy.items ?? [];
  const lines = numbers.map((n) => {
    const item = byNumber.get(n);
    const sha = item?.mergeWakes?.findLast((entry) => entry.sha)?.sha;
    return `- #${n} ${item?.title ?? "(removed)"}: ${sha ? `merged at ${sha.slice(0, 10)}` : "no merge commit on record"}`;
  });
  const release = batch?.release
    ? `${batch.release.branch} at ${batch.release.commit.slice(0, 10)}`
    : "no release branch on record";
  const desk = "node ~/.claude/skills/dev-desk/desk.mjs items";
  queueWake(state, {
    id: `fleet-wake:deployed-${deploy.id}-${id}`,
    at,
    mode: "queue",
    kind: "deployed",
    text: releaseWords(
      state,
      [
        `[Hub] Deployed: release helper ${actor} reports deploy #${deploy.number} live${batch ? ` (batch #${batch.number})` : ""}: ${deploy.summary ?? "no summary"}`,
        `Release: ${release}`,
        ...lines,
        `Next: check it from the system (the live build), merge the release branch back into the dev branch, then remove the shipped flags in one cleanup commit (${desk} release cleanup ${batch?.number ?? "<batch #>"}).`,
        ...(later.length
          ? [
              `Still to install, each once its chat is idle: ${later.join(", ")}. Ask the Board's Install for them with batch ${batch?.id ?? "<id>"}; the deploy is done, and its line turns to "installed" by itself.`,
            ]
          : []),
      ].join("\n"),
    ),
  });
}

function changeDeploys(
  state,
  body,
  { at, by, id, actor, helper = false, repoBusy = null, rules = false, machines = [] },
) {
  const who = isAgent(by) ? (actor ?? "agent") : "rigo";
  const op = body.op;
  state.deploys ??= [];
  const current = openDeploy(state);
  if (op === "deploy-request") {
    if (isAgent(by)) return { error: "Only Rigo asks for a deploy." };
    // One rolling release: the press is for exactly the number and items his screen showed.
    const press = checkPress(state, body);
    if (press.error) return { error: press.error };
    if (press.again) return { state, deploy: press.again, message: null };
    if (!DEPLOY_URGENCIES.includes(body.urgency)) return { error: "urgency is wait or now" };
    // A refused press still closes the stale batches it found (`keep`), so a reload doesn't
    // offer the same one again.
    const before = structuredClone(state);
    const refused = (result) => {
      if (!result.error) return result;
      const keep = before;
      if (supersedeStale(keep, { at, who: "rigo" }).length === 0) return result;
      touch(keep, null, at, by);
      return { error: result.error, keep };
    };
    // While a deploy runs, the press queues: its batch is approved now and starts when that ends.
    const queue = deployNextOn() && current?.status === "running";
    const queued = queue ? queuedDeploy(state) : null;
    if (queued)
      return refused({
        error: `Batch #${namedBatch(state, queued.requestBatch)?.number ?? "?"} already goes next; undo it first to queue another.`,
      });
    if (press.next && current && !queue)
      return {
        error: `Release ${releaseOfDeploy(state, current) ?? current.number} starts first; press again once it is running.`,
      };
    if (current && !queue) {
      // a press naming another batch than the one asked for isn't an expedite.
      if (body.batch) {
        const named = namedBatch(state, body.batch);
        if (!named || (named.id !== current.requestBatch && named.id !== current.batch))
          return refused({ error: "A deploy is already asked for or running." });
      }
      // Asking again to expedite a waiting deploy hurries the one already asked for.
      if (body.urgency !== "now" || current.urgency === "now")
        return { error: "A deploy is already asked for or running." };
      current.urgency = "now";
      current.toldAt = null;
      touch(state, null, at, by);
      current.version = state.version;
      return { state, deploy: current, message: deployMessage(state, current) };
    }
    const deploy = {
      id,
      number: (state.deploys.at(-1)?.number ?? 0) + 1,
      urgency: body.urgency,
      status: queue ? "queued" : "requested",
      requestedAt: at,
      requestedBy: by,
      startedAt: null,
      finishedAt: null,
      toldAt: null,
      steps: [],
      items: waitingToDeploy(state).map((item) => item.number),
      prs: [],
      summary: null,
    };
    // Pressing Deploy is Rigo's one tap: it makes the release he saw, or approves the older one
    // he named, nothing else. "Deploy anyway" rides on the press, for that release only.
    const approved = press.next
      ? { batch: takeNext(state, press, { at, id: `${id}-b`, by }) }
      : approveForDeploy(state, { at, batch: press.older.id });
    if (approved.error) return refused(approved);
    deploy.requestBatch = approved.batch.id;
    deploy.number = approved.batch.number;
    if (press.next && press.carry.length) deploy.bypass = true;
    if (approved.fromProposal) deploy.approvedProposal = true;
    if (approved.reused) deploy.reusedBatch = true;
    deploy.items = [...approved.batch.items];
    touch(state, null, at, by);
    deploy.version = state.version;
    state.deploys = [...state.deploys, deploy].slice(-MAX_DEPLOYS);
    // A queued one is told to the agent when it starts, not now.
    return { state, deploy, message: queue ? null : deployMessage(state, deploy) };
  }
  if (op === "deploy-ack") {
    // Rigo saw a failed deploy on the Needs you list, or (#84) the deployed notice.
    if (isAgent(by)) return { error: "Only Rigo dismisses a failed deploy." };
    const failed = state.deploys.find(
      (deploy) =>
        deploy.id === body.deploy &&
        (deploy.status === "failed" || (deploy.status === "done" && deploy.notice)),
    );
    if (!failed) return { error: "No such failed or deployed notice." };
    failed.ackedAt = at;
    return { state, deploy: failed };
  }
  if (op === "deploy-snooze") {
    // Rigo's Later on a failed deploy: off Needs you until the time, then back.
    if (isAgent(by)) return { error: "Only Rigo snoozes a failed deploy." };
    const failed = state.deploys.find(
      (deploy) => deploy.id === body.deploy && deploy.status === "failed" && !deploy.ackedAt,
    );
    if (!failed) return { error: "No such failed deploy." };
    const until = Date.parse(String(body.until ?? ""));
    if (!Number.isFinite(until)) return { error: "until is a date and time" };
    failed.snoozedUntil = new Date(until).toISOString();
    return { state, deploy: failed };
  }
  if (op === "deploy-cancel") {
    if (isAgent(by)) return { error: "Only Rigo cancels a deploy." };
    const target = queuedDeploy(state) ?? current;
    if (!target || target.status === "running")
      return { error: "Only a deploy that hasn't started can be cancelled." };
    target.status = "cancelled";
    target.finishedAt = at;
    const asked = (state.batches ?? []).find((batch) => batch.id === target.requestBatch);
    // The press approved the dev thread's proposal: cancelling hands it back to wait for Rigo.
    if (asked?.status === "approved" && !asked.deploy && target.approvedProposal) {
      asked.status = "proposed";
      asked.decidedAt = null;
      asked.decidedBy = null;
      // #89: a cancelled Deploy anyway takes its bypass back too (the log keeps it).
      if (target.bypass) delete asked.bypass;
      asked.log = [...(asked.log ?? []), { at, by: who, what: "deploy cancelled; waiting again" }];
    } else if (asked?.status === "approved" && !asked.deploy && !target.reusedBatch)
      changeBatches(state, { op: "release-withdraw", batch: asked.id }, { at, who, rigo: true });
    touch(state, null, at, by);
    return { state, deploy: target };
  }
  if (!isAgent(by)) return { error: "The agent reports a deploy's progress." };
  // #84: a helper deploys only the approved batch its dev thread handed it (items release hand).
  const handed = helper ? handedBatch(state, actor) : null;
  if (helper && !handed)
    return {
      error:
        "A helper never deploys unless its dev thread handed it an approved batch (items release hand <batch #> --helper <thread id>).",
    };
  if (handed) {
    const named = body.batch === undefined ? null : String(body.batch).replace(/^#/, "");
    if (op === "deploy-start" && named !== handed.id && named !== String(handed.number))
      return {
        error: `Start the deploy with the batch you were handed: --batch ${handed.id} (batch #${handed.number}).`,
      };
    if (op !== "deploy-start" && current?.batch && current.batch !== handed.id)
      return {
        error: `The running deploy isn't batch #${handed.number}, the one you were handed.`,
      };
    // #74 stays: a release helper never asks Rigo for a go-ahead; its dev thread does.
    if (op === "deploy-wait")
      return {
        error:
          'A release helper never asks for a go-ahead. Stop before going live, record it (items deploy step "Stopped: <why>"), and report back to the dev thread; it raises the wait.',
      };
  }
  const text = optional(body.text, MAX.field);
  if (op === "deploy-start") {
    // The agent may also deploy on its own (Rigo said push in the chat): that starts one too.
    const deploy = current ?? {
      id,
      number: (state.deploys.at(-1)?.number ?? 0) + 1,
      urgency: "wait",
      status: "requested",
      requestedAt: at,
      requestedBy: "chat",
      startedAt: null,
      finishedAt: null,
      toldAt: at,
      steps: [],
      items: waitingToDeploy(state).map((item) => item.number),
      prs: [],
      summary: null,
      version: state.version,
    };
    // Two releases never run at once: another batch's start waits for the running one to end.
    const asked = handed ?? namedBatch(state, body.batch);
    if (deploy.status === "running" && deploy.batch && asked && asked.id !== deploy.batch)
      return {
        error: `Deploy #${deploy.number} is still running; batch #${asked.number} waits until it ends.`,
      };
    // #65: only under a batch Rigo approved (or the one his Deploy press recorded).
    if (deploy.status !== "running") {
      // One release per repo at a time: a later batch is rebuilt on the live commit first.
      if (repoBusy)
        return {
          error: `Another chat on this repo is deploying (${repoBusy}). Wait for it, then rebuild this batch on the live commit.`,
        };
      // While Rigo's Deploy press is recorded, the start runs exactly his batch, nothing else.
      if (deploy.requestBatch) {
        const asked = (state.batches ?? []).find((b) => b.id === deploy.requestBatch);
        const named = handed ?? (body.batch ? namedBatch(state, body.batch) : null);
        if ((handed || body.batch) && named?.id !== deploy.requestBatch)
          return {
            error: `Rigo's Deploy press asked for batch #${asked?.number ?? "?"} (id ${deploy.requestBatch}); start that one, or he cancels the request first.`,
          };
      }
      // The desk's git check of which merges the batch's release commit holds (releaseBatches.mjs).
      const scope = { mergeChecks: body.mergeChecks ?? [] };
      const pressed = namedBatch(state, deploy.requestBatch);
      const broken = pressed?.rolling ? brokenItems(state, pressed) : [];
      if (broken.length)
        return {
          error: `${broken.map((n) => `#${n}`).join(", ")} no longer counts as passed, so release ${pressed.number} can't start.`,
        };
      let bound = bindBatch(state, deploy, handed?.id ?? body.batch ?? deploy.requestBatch, {
        at,
        who,
        ...scope,
      });
      // A deploy Rigo asked for runs his batch or nothing: never an older one if his is gone.
      if (bound.error && !body.batch && !handed && !deploy.requestBatch)
        bound = bindBatch(state, deploy, undefined, { at, who, ...scope });
      if (bound.error) return bound;
      deploy.items = [...bound.batch.items];
      if (!current) deploy.number = bound.batch.number;
    }
    if (!current) state.deploys = [...state.deploys, deploy].slice(-MAX_DEPLOYS);
    deploy.status = "running";
    deploy.startedAt ??= at;
    deploy.toldAt ??= at;
    if (text) deploy.steps = [...deploy.steps, { at, text }];
    touch(state, null, at, by);
    return { state, deploy };
  }
  if (!current || current.status !== "running")
    return { error: "No deploy is running; start one first." };
  // #93: past a risky change only with Rigo's OK: no step or done while his go-ahead is unanswered.
  if (rules && (op === "deploy-step" || op === "deploy-done") && unansweredWait(state, current))
    return {
      error: `Refused: this deploy waits for Rigo's go-ahead (${current.waitingFor.text}). Carry on only once he answers; a no ends it with items deploy failed.`,
    };
  if (op === "deploy-step") {
    if (!text) return { error: "A step needs text." };
    current.steps = [...current.steps, { at, text }].slice(-MAX_DEPLOY_STEPS);
    // Any step after a wait means the go-ahead came (or the wait is over).
    delete current.waitingFor;
    touch(state, null, at, by);
    return { state, deploy: current };
  }
  if (op === "deploy-wait") {
    // A critical change (#3): the deploy holds for Rigo's one-tap go-ahead, raised as an
    // approval on the item so it shows red on his phone, and answered like any approval.
    if (!text) return { error: "Say why this deploy needs Rigo's go-ahead." };
    const item = (state.items ?? []).find((entry) => entry.number === Number(body.item));
    if (!item) return { error: "Name the item the go-ahead is for (--item <#n>)." };
    const ask = `Go-ahead to deploy: ${text}`;
    current.waitingFor = { at, text, item: item.number };
    current.steps = [...current.steps, { at, text: `Waiting for Rigo's go-ahead: ${text}` }].slice(
      -MAX_DEPLOY_STEPS,
    );
    item.blocked = {
      kind: "approval",
      text: ask,
      at,
      answeredAt: null,
      // A go-ahead offers Approve and Decline, typed pre-release.
      options: ["Approve", "Decline"],
      where: "phone",
      type: "pre-release",
      deployHold: current.id,
      // Entry rules: built from the batch: what goes live, and what each answer does.
      ...holdFields(state, current, text),
    };
    item.comments.push({ id, kind: "note", by, at, text: `approval: ${ask}`, images: [] });
    touch(state, item, at, by);
    return { state, deploy: current, item };
  }
  if (op === "deploy-rollback") {
    // The app didn't come up: the agent put the last good release back. Ends the deploy as
    // failed, so it shows on Needs you with what happened.
    if (!text) return { error: "Say what didn't come up and what you rolled back to." };
    current.steps = [...current.steps, { at, text: `Rolled back: ${text}` }].slice(
      -MAX_DEPLOY_STEPS,
    );
    current.status = "failed";
    current.rolledBack = true;
    current.finishedAt = at;
    current.summary = `rolled back to the last good release: ${text}`;
    delete current.waitingFor;
    finishBatch(state, current, { at, who, done: false });
    touch(state, null, at, by);
    startQueued(state, current, { at });
    return { state, deploy: current };
  }
  if (op === "deploy-done" || op === "deploy-failed") {
    // A deploy that changed nothing ended fine; it isn't a failure on his list.
    if (op === "deploy-failed" && /^\s*no change\b/i.test(text))
      return {
        error:
          'Nothing changed, so the deploy didn\'t fail: record it with items deploy done "No change: <why>".',
      };
    // Live and verified is done; a machine whose chat is busy installs after it (--later).
    const later = op === "deploy-done" ? followUpsFrom(body.later, machines) : { followUps: [] };
    if (later.error) return later;
    if (later.followUps.length) current.followUps = later.followUps;
    current.status = op === "deploy-done" ? "done" : "failed";
    current.finishedAt = at;
    current.summary = text;
    delete current.waitingFor;
    finishBatch(state, current, { at, who, done: op === "deploy-done" });
    const prs = Array.isArray(body.prs) ? body.prs.filter((pr) => typeof pr === "string") : [];
    current.prs = [...new Set([...current.prs, ...prs])].slice(0, 10);
    if (op === "deploy-done") {
      // #68, C10: only the batch's items went out.
      const batch = (state.batches ?? []).find((entry) => entry.id === current.batch);
      const carried = new Set(batch?.items ?? current.items);
      for (const item of state.items ?? [])
        if (carried.has(item.number)) {
          item.deployedAt = at;
          doneByHub(state, item, { at, id });
        }
      // #84: Rigo hears it went live (Needs you as an FYI that clears on view, and his phone).
      // Not one that shipped by itself: that is a line on Deploys only.
      if (!current.auto) current.notice = true;
      // #84: a release helper finished it: its dev thread hears with the item → commit list.
      if (handed) deployedWake(state, current, batch, { at, id, actor });
    }
    touch(state, null, at, by);
    startQueued(state, current, { at });
    return { state, deploy: current };
  }
  return {
    error:
      "deploy op is deploy-request, deploy-cancel, deploy-start, deploy-step, deploy-wait, deploy-rollback, deploy-done or deploy-failed",
  };
}

/** Rigo's latest word on an item: a note, picture, voice, pass/fail or answer (#9). */
function lastRigoAt(item) {
  let latest = "";
  for (const comment of item.comments ?? []) {
    if (!isAgent(comment.by) && comment.at > latest) latest = comment.at;
    if (comment.answer && !isAgent(comment.answer.by) && comment.answer.at > latest)
      latest = comment.answer.at;
  }
  return latest;
}

const PROGRESS_NOTE = new RegExp(`^(${PROGRESS_STAGES.join("|")}): `);
const MAX_UNOPENED = 6;

const withoutEmpty = (body) =>
  Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));

/** An item's "For you" record as the agent sets it, or null without what Rigo does next. */
function briefOf(item, body, { at, by }) {
  const next = clip(body.next, MAX.field);
  if (!next) return null;
  // What was asked lasts; where it stands is only true when it is said again.
  const asked = optional(body.asked, MAX.field) ?? item.forYou?.asked ?? null;
  const stands = optional(body.stands, MAX.field);
  return {
    answer: optional(body.answer, MAX.field),
    next,
    at,
    by,
    ...(asked ? { asked } : {}),
    ...(stands ? { stands } : {}),
  };
}

/**
 * #9: the "For you" box at the top of an item card. `answer` is what the agent set, or else its
 * latest note after Rigo's latest note; `stale` when Rigo has written since the agent set it;
 * `missing` when an open item has no box yet; `unopened` the agent's posts since Rigo last opened
 * the item (newest first).
 */
export function forYouView(item) {
  const set = item.forYou ?? null;
  const rigoAt = lastRigoAt(item);
  const stale = Boolean(set) && rigoAt > set.at;
  const own = set?.answer && !stale ? set.answer : null;
  const reply = rigoAt
    ? (item.comments ?? [])
        .filter(
          (c) =>
            isAgent(c.by) &&
            c.at > rigoAt &&
            (c.kind === "note" || c.kind === "interpretation") &&
            !PROGRESS_NOTE.test(c.text ?? ""),
        )
        .at(-1)
    : undefined;
  const seen = item.rigoSeenAt ?? "";
  const unopened = (item.comments ?? [])
    .filter((c) => isAgent(c.by) && c.at > seen && !c.withdrawnAt)
    .slice(-MAX_UNOPENED)
    .reverse()
    .map((c) => ({ id: c.id, kind: c.kind, at: c.at, text: clip(firstLine(c.text), 160) }));
  return {
    answer: own ?? (reply ? reply.text : null),
    answerFrom: own ? "agent" : reply ? "note" : null,
    next: set?.next ?? null,
    asked: set?.asked ?? null,
    stands: set?.stands ?? null,
    at: set?.at ?? null,
    stale,
    missing: !set && item.status !== "done",
    unopened,
  };
}

export function itemsView(state, role = null) {
  const current = state ?? emptyItems();
  const agentSeen = current.agentSeen ?? 0;
  return {
    version: current.version ?? 0,
    humanVersion: current.humanVersion ?? 0,
    agentSeen,
    mode: chatMode(current.mode, role),
    laterTime: LATER_TIME.test(current.laterTime ?? "") ? current.laterTime : DEFAULT_LATER_TIME,
    laterZone: validZone(current.laterZone) ? current.laterZone : DEFAULT_LATER_ZONE,
    toldVersion: current.toldVersion ?? 0,
    deploys: (current.deploys ?? []).map(({ version: _version, ...deploy }) => deploy),
    // A stale approved batch reads as superseded even before a write closes it, so the Deploys
    // view never offers it again after the hub refused it.
    batches: (current.batches ?? []).map((batch) => {
      const by = supersededBy(current, batch);
      return by ? { ...batch, status: "superseded", supersededBy: by.id } : batch;
    }),
    nextRelease: nextRelease(current),
    // #89: what Deploy would be held back by, so the Deploys view lists it and offers Deploy anyway.
    deployGate: viewGate(current),
    // Passed items no release carried yet: what the Deploys card counts as ready.
    releaseReady: passedWaiting(current),
    lastPickupAt: current.lastPickupAt ?? null,
    items: (current.items ?? []).map((item) => ({
      ...viewItem(current, item, agentSeen),
      milestone: milestoneOf(item, current.items),
    })),
    // #90: the pinned Agent asks entry (null until an agent files a question there).
    asks: current.generalAsks ? viewItem(current, current.generalAsks, agentSeen) : null,
  };
}

function viewItem(current, item, agentSeen) {
  const { changes: _changes, agentSeen: _seen, ...rest } = item;
  return {
    ...rest,
    handedAt: item.handedAt ?? null,
    flagged: item.flagged === true,
    // #91: why it has no flag (legacy items never had one; that isn't Rigo's switch).
    flagOff: flagOffReason(current, item),
    kind: kindOf(item),
    check: item.check ?? null,
    // Its newest check passed (a passed test card, or a plumbing item's agent check).
    passed: checkPassed(item),
    // Mockups and sheets still waiting for Rigo's marks (reviewQueue's openReview).
    reviews: openReviews(item),
    summary: itemSummary(item),
    forYou: forYouView(item),
    unread: unreadChanges(item, item.agentSeen ?? agentSeen).map((change) => change.what),
  };
}
