// An auditor's finding goes to the agent it is about: which chat has it, the hub's message to it and
// a reminder at most once a day, the agent's answer and the auditor's re-check. Everything is kept
// on the finding itself, so a hub restart neither repeats nor forgets a message. Pure.

import { ALERTING, SEVERITY_LABEL } from "./accountability.mjs";
import { projectApp } from "./chatSummary.mjs";
import { currentChat, recordOfChat } from "./records.mjs";
import { emptyItems, queueWake, WAKE_KEEP_MS } from "./workItems.mjs";

const DESK = "node ~/.claude/skills/dev-desk/desk.mjs";
export const REMIND_MS = 24 * 60 * 60_000;
/** A machine quiet this long has its chats counted as gone (as projects.mjs liveAgentChat). */
const QUIET_MS = 24 * 60 * 60_000;

const ms = (value) => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
};
const clip = (value, max) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
const openFindings = (doc) =>
  (doc?.accountability?.findings ?? []).filter((finding) => finding.status === "open");

/** The chat that has the finding now (its items may have moved since), or null. */
export const findingChat = (doc, finding) =>
  finding?.routed ? currentChat(doc, finding.routed.chat) : null;

/** Where an open finding stands: no-agent, with-agent, answered or sent-back. */
export function findingState(finding) {
  if (!finding.routed) return "no-agent";
  if (finding.reply) return "answered";
  return finding.sentBack ? "sent-back" : "with-agent";
}

/**
 * Where the chats are. `settled` is false just after a hub start, when a missing chat may only not
 * have reported yet; `developerOf(doc, app)` is the repo's live developer agent.
 * @typedef {{ presence: Map<string, any>, settled: boolean, nowMs: number, apps: Map<string, string>, developerOf: (doc: any, app: string) => string | null, canWake: (id: string) => boolean, appOf: (id: string) => string | null, parentOf: (id: string) => string | null }} Places
 */

/** "live", "gone" or "unknown" (too soon after a start to say). */
function chatState(threadId, { presence, settled, nowMs }) {
  const seen = presence.get(threadId);
  if (!seen) return settled ? "gone" : "unknown";
  return seen.archived || nowMs - ms(seen.seenAt) > QUIET_MS ? "gone" : "live";
}

/** The repo page app a chat belongs to: its own, its record's, its Work Items', else its dev thread's. */
function appOfChat(doc, threadId, places, depth = 0) {
  const app =
    places.appOf(threadId) ??
    recordOfChat(doc, threadId)?.record.app ??
    projectApp(places.apps, doc.workItems?.[threadId]?.app);
  if (app || depth > 1) return app ?? null;
  const parent = places.parentOf(threadId);
  return parent ? appOfChat(doc, parent, places, depth + 1) : null;
}

/**
 * Who gets the finding: the chat it is about, else its repo's developer agent. `{ chat, why }`,
 * `{ none: true }` when no agent can be found, or null when it is too soon to say.
 */
function routeOf(doc, finding, places) {
  const known = (id) => places.presence.has(id) || Boolean(doc.work?.[id] ?? doc.workItems?.[id]);
  const about = finding.chat ?? (known(finding.origin) ? finding.origin : null);
  const named = about ? currentChat(doc, about) : null;
  const state = named ? chatState(named, places) : "gone";
  if (state === "live") return { chat: named, why: "about" };
  // The right developer chat may be among those not heard from yet.
  if (state === "unknown" || !places.settled) return null;
  const repo = /^([\w./-]+)#\d+$/.exec(finding.origin)?.[1] ?? null;
  const app =
    (named && appOfChat(doc, named, places)) ||
    (repo && projectApp(places.apps, repo.split("/").at(-1)));
  const chat = app ? places.developerOf(doc, app) : null;
  return chat ? { chat, why: named ? "chat-gone" : "no-chat" } : { none: true };
}

/**
 * What is due now: `routes` ({ id, chat, why } or { id, none }) and `wakes`
 * ({ chat, news: ids, overdue: ids }). Reads `doc`, changes nothing.
 * @param {any} doc
 * @param {Places} places
 */
export function findingsDue(doc, places) {
  const { nowMs, canWake } = places;
  const routes = [];
  const chats = new Map();
  const of = (chat) => {
    if (!chats.has(chat)) chats.set(chat, { news: [], overdue: [], remindedMs: 0 });
    return chats.get(chat);
  };
  for (const finding of doc?.accountability?.findings ?? []) {
    const had = findingChat(doc, finding);
    if (finding.status !== "open") {
      if (had) of(had).remindedMs = Math.max(of(had).remindedMs, ms(finding.remindedAt));
      continue;
    }
    let chat = had;
    let moved = false;
    if (!had || chatState(had, places) === "gone") {
      const route = routeOf(doc, finding, places);
      if (route?.chat && route.chat !== had) {
        routes.push({ id: finding.id, ...route });
        chat = route.chat;
        moved = true;
      } else if (route?.none) {
        if (had || !finding.noAgentAt) routes.push({ id: finding.id, none: true });
        chat = null;
      }
    }
    if (!chat) continue;
    const entry = of(chat);
    entry.remindedMs = Math.max(entry.remindedMs, ms(finding.remindedAt));
    if (finding.reply) continue;
    const since = moved ? nowMs : Math.max(ms(finding.routed?.at), ms(finding.sentBack?.at));
    const told = ms(finding.wokeAt);
    if (ALERTING.has(finding.severity) && (moved || told < since)) entry.news.push(finding.id);
    else if (nowMs - Math.max(since, told, ms(finding.remindedAt)) >= REMIND_MS)
      entry.overdue.push(finding.id);
  }
  const wakes = [];
  for (const [chat, { news, overdue, remindedMs }] of chats) {
    if (!canWake(chat)) continue;
    const remind = nowMs - remindedMs >= REMIND_MS ? overdue : [];
    // A reminder waits its turn behind any message still on its way; news doesn't.
    if (news.length > 0 || (remind.length > 0 && !wakeWaiting(doc.workItems?.[chat], nowMs)))
      wakes.push({ chat, news, overdue: remind });
  }
  return { routes, wakes };
}

/** Whether a hub message to this chat is still waiting to be collected. */
export const wakeWaiting = (state, nowMs) =>
  Boolean(state?.wake) ||
  (state?.phoneWakes ?? []).some((wake) => nowMs - ms(wake.at) < WAKE_KEEP_MS);

const ROUTE_WORDS = {
  "chat-gone": " (its chat is gone; you are its repo's developer agent)",
  "no-chat": " (it names no chat; you are its repo's developer agent)",
};

function findingLines(finding) {
  const back = finding.sentBack ? `\n    Sent back by the auditor: ${finding.sentBack.text}` : "";
  return `- ${finding.id} · ${SEVERITY_LABEL[finding.severity]}: ${finding.claim}${ROUTE_WORDS[finding.routed.why] ?? ""}\n    Origin: ${finding.origin}${back}`;
}

function wakeText(news, overdue, others) {
  return [
    news.length > 0
      ? `[Hub] The auditor has ${news.length === 1 ? "a finding" : `${news.length} findings`} for you:`
      : "[Hub] Auditor findings still open on this chat, unanswered for a day or more:",
    ...news.map(findingLines),
    ...(news.length > 0 && overdue.length > 0 ? ["Still unanswered from before:"] : []),
    ...overdue.map(findingLines),
    ...(others > 0 ? [`${others} more open on this chat, for when you get to them.`] : []),
    "",
    `Read the evidence: ${DESK} finding. Finish what you're on first, then for each one either fix it and say so: ${DESK} finding fixed <id> "<what you did>" --evidence "<command and result, commit or link>", or, if it's wrong, ${DESK} finding dispute <id> "<why>".`,
    "The auditor re-checks and closes it or sends it back. Don't report it to Rigo; ask him (items ask) only when the fix needs his decision.",
  ].join("\n");
}

/**
 * Does what findingsDue says, on `doc`: puts each finding on its chat and queues one message per
 * chat. Returns what it did, for the log.
 * @type {(doc: any, places: Places, at: string) => ReturnType<typeof findingsDue>}
 */
export function planFindings(doc, places, at) {
  const due = findingsDue(doc, places);
  const byId = new Map(openFindings(doc).map((finding) => [finding.id, finding]));
  for (const { id, chat, why, none } of due.routes) {
    const finding = byId.get(id);
    if (none) {
      delete finding.routed;
      finding.noAgentAt = at;
    } else {
      finding.routed = { chat, why, at };
      delete finding.noAgentAt;
    }
  }
  for (const { chat, news, overdue } of due.wakes) {
    const pick = (ids) => ids.map((id) => byId.get(id));
    const told = new Set([...news, ...overdue]);
    const others = [...byId.values()].filter(
      (finding) => !finding.reply && !told.has(finding.id) && findingChat(doc, finding) === chat,
    ).length;
    doc.workItems ??= {};
    const state = (doc.workItems[chat] ??= emptyItems());
    queueWake(state, {
      id: `fleet-wake:findings-${chat}-${ms(at)}`,
      at,
      mode: "queue",
      kind: "findings",
      text: wakeText(pick(news), pick(overdue), others),
    });
    for (const finding of pick(news)) finding.wokeAt = at;
    for (const finding of pick(overdue)) finding.remindedAt = at;
  }
  return due;
}

const REPLIES = ["fixed", "disputed"];

/**
 * The agent's answer: { finding, outcome: "fixed" | "disputed", text, evidence }. Only the chat
 * that has the finding answers; it stays open until the auditor's re-check.
 */
export function replyFinding(doc, body, { at, chat }) {
  const finding = openFindings(doc).find((entry) => entry.id === body?.finding);
  if (!finding) return { error: `No open finding ${body?.finding ?? ""}.` };
  if (!chat || findingChat(doc, finding) !== chat)
    return { error: "Only the chat this finding was sent to answers it." };
  if (!REPLIES.includes(body?.outcome)) return { error: `outcome is ${REPLIES.join(" or ")}` };
  const text = clip(body?.text, 600);
  if (!text)
    return {
      error: body.outcome === "fixed" ? "Say what you did." : "Say why the finding doesn't hold.",
    };
  const evidence = typeof body?.evidence === "string" ? body.evidence.trim().slice(0, 2000) : "";
  if (body.outcome === "fixed" && !evidence)
    return {
      error: "A fix needs its evidence (--evidence): a command and result, commit or link.",
    };
  finding.reply = { outcome: body.outcome, text, evidence: evidence || null, chat, at };
  return { finding };
}

/**
 * The auditor's re-check: { finding, outcome: "resolved" | "wrong" | "back", text }. `auditor` is
 * the chat the server checked is the auditor Rigo allowed; it never closes one about itself.
 */
export function recheckFinding(doc, body, { at, auditor }) {
  const finding = openFindings(doc).find((entry) => entry.id === body?.finding);
  if (!finding) return { error: `No open finding ${body?.finding ?? ""}.` };
  const audited = [finding.chat && currentChat(doc, finding.chat), findingChat(doc, finding)];
  if (!auditor || audited.includes(auditor))
    return { error: "A chat never closes a finding about itself; Rigo does, on the hub's page." };
  const text = clip(body?.text, 600);
  if (!text) return { error: "Say what you re-checked." };
  if (body?.outcome === "back") {
    if (!finding.reply)
      return {
        error: "The agent hasn't answered this finding yet; there is nothing to send back.",
      };
    finding.sentBack = { at, text, reply: finding.reply };
    delete finding.reply;
    return { finding };
  }
  if (body?.outcome !== "resolved" && body?.outcome !== "wrong")
    return { error: "outcome is resolved, wrong or back" };
  Object.assign(finding, {
    status: body.outcome,
    closedAt: at,
    closedBy: "auditor",
    note: text,
  });
  return { finding };
}

/** The open findings a chat has, for its Work Items: newest first, without the hub's own marks. */
export function findingsOf(doc, threadId) {
  return openFindings(doc)
    .filter((finding) => findingChat(doc, finding) === threadId)
    .map((finding) => ({
      id: finding.id,
      severity: finding.severity,
      claim: finding.claim,
      evidence: finding.evidence,
      origin: finding.origin,
      at: finding.at,
      state: findingState(finding),
      why: finding.routed.why,
      reply: finding.reply ?? null,
      sentBack: finding.sentBack ? { at: finding.sentBack.at, text: finding.sentBack.text } : null,
    }))
    .toSorted((a, b) => String(b.at).localeCompare(String(a.at)));
}

/** Every finding still open, whenever it was filed, oldest first: for the weekly review. */
export function stillOpen(doc, chats = new Map()) {
  return openFindings(doc)
    .map((finding) => {
      const chat = findingChat(doc, finding);
      return {
        id: finding.id,
        severity: finding.severity,
        claim: finding.claim,
        origin: finding.origin,
        at: finding.at,
        state: findingState(finding),
        chat,
        title: chats.get(chat)?.title ?? null,
        answer: finding.reply ?? null,
        remindedAt: finding.remindedAt ?? null,
      };
    })
    .toSorted((a, b) => String(a.at).localeCompare(String(b.at)));
}
