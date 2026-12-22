// Needs you (#2, #99): the one list GET /fleet/needs serves the computer and the phone. What was
// raised (needsList), plus the questions to answer one by one (the phone's Answer tab), open hot
// fix tickets, checks waiting on a computer (Ready to test), held items and what is snoozed.

import {
  agentName,
  itemLinks,
  itemsApp,
  needPlace,
  needsList,
  roleKey,
  whereFor,
  withHistory,
} from "./needs.mjs";
import { FIRST_ROLES, NEED_ORDER, itemLive, typeOf } from "./needTypes.mjs";
import { ticketSnoozed } from "./projects.mjs";
import { reviewRows } from "./reviewQueue.mjs";
import { withSettleKeys } from "./settledAsks.mjs";
import {
  HOLD_STATUSES,
  itemSummary,
  openChatAsks,
  stuckSince,
  waitingOnRigo,
  withAsks,
  withDevThread,
} from "./workItems.mjs";

const afterHandBack = (item, comment) =>
  (comment.escalatedAt ?? comment.at) > (item.handedBackAt ?? "");

/**
 * What a ticket opened from the panel shows (#13): the agent's three summaries (issue, resolution,
 * Procore), what was said (theirs and anything sent before drafts were retired; the newest few),
 * the agent's steps, its branch and link, and its agent chat with the machine it runs on.
 */
export function ticketDetail(ticket, chats) {
  const agentId = typeof ticket.agent === "string" && ticket.agent ? ticket.agent : null;
  const chat = agentId ? (chats.get(agentId) ?? null) : null;
  return {
    branch: ticket.branch ?? null,
    link: ticket.link ?? null,
    steps: (ticket.steps ?? []).slice(-12).map((step) => ({ text: step.text, at: step.at })),
    summary: ticket.summary
      ? {
          issue: ticket.summary.issue ?? null,
          resolution: ticket.summary.resolution ?? null,
          procore: ticket.summary.procore ?? null,
          at: ticket.summary.at ?? null,
        }
      : null,
    messages: (ticket.messages ?? [])
      .filter((message) => message.from !== "draft")
      .slice(-8)
      .map((message) => ({ from: message.from, text: message.text, at: message.at })),
    agent: agentId
      ? {
          threadId: agentId,
          environmentId: chat?.environmentId ?? null,
          chat: chat?.title ?? null,
          machine: chat?.machine ?? null,
        }
      : null,
  };
}

/** One question's place, the same for a Needs you twin and a phone ask. */
const twinKey = (entry) =>
  typeof entry.chatAsk === "string"
    ? `${entry.threadId}|chat|${entry.chatAsk}`
    : `${entry.threadId}|${entry.item?.id ?? ""}|${entry.question ?? ""}`;

/**
 * `chats`: thread id → { environmentId, title, machine }; `tickets`: open and recently closed;
 * `rowSnoozes`: rowSnoozesOf(doc); `apps`: chatSummary's projectApps. `held` is what
 * waits on someone else or is parked (#7), with its reason, for Everything else. `extra`: the
 * auditor's Needs you entries (#80).
 */
export function needsView(
  workItems,
  chats,
  tickets,
  nowMs,
  rowSnoozes = {},
  apps = new Map(),
  extra = [],
  options = {},
) {
  // Typed entries; a post-release ask stays off every list until live.
  const listed = needsList(workItems, chats, nowMs, apps, extra, options);
  const clean = options.clean === true;
  // What a phone ask shows of its type, and whether it waits for the deploy.
  const typed = (state, item, raised, fallback) => {
    const type = typeOf(raised, fallback);
    if (type === "post-release" && !itemLive(state, item)) return null;
    return {
      type,
      role: roleKey(state),
      ...(raised.why ? { why: raised.why } : {}),
      ...(raised.rec ? { rec: raised.rec } : {}),
      ...(Array.isArray(raised.choices) ? { choices: raised.choices } : {}),
      ...(raised.changes ? { changes: raised.changes } : {}),
      ...(Array.isArray(raised.steps) ? { steps: raised.steps } : {}),
      ...(Array.isArray(raised.links) && raised.links.length ? { links: raised.links } : {}),
      ...(Array.isArray(raised.itemRefs) ? { itemRefs: raised.itemRefs } : {}),
    };
  };
  // Every need, item questions included: the phone walks those in its Answer tab (asks below).
  const { needs, snoozed } = listed;
  const asks = [];
  const toTest = [];
  const snoozedNeeds = [];
  const held = [];
  // items sitting at Test with nothing for Rigo, for his Me list's "Stuck with an agent".
  const stuck = [];
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const chat = chats.get(threadId) ?? null;
    const where = {
      threadId,
      environmentId: chat?.environmentId ?? null,
      // #98 gap 7: the chat's last known name once its machine stops reporting it.
      chat: chat?.title ?? state?.chatTitle ?? null,
      app: itemsApp(state, apps),
      agent: agentName(state),
      machine: chat?.machine ?? null,
      ...(clean ? needPlace(threadId, state, { ...options, workItems, apps, chats }) : {}),
    };
    // a ticket's or helper's chat with no repo of its own takes its ticket's or dev thread's.
    if (clean && where.repo) where.app = where.repo;
    // With the flag: a chat's own questions and Allow / Decline asks walk the Answer tab too.
    if (clean)
      for (const ask of openChatAsks(state)) {
        if (ask.snoozedUntil && Date.parse(ask.snoozedUntil) > nowMs) continue;
        asks.push({
          id: `${threadId}:chat-${ask.id}`,
          ...where,
          item: ask.item
            ? { id: ask.item.id, number: ask.item.number, title: ask.item.title }
            : { id: `chat-${ask.id}`, number: 0, title: "Asked in the chat" },
          question: null,
          chatAsk: ask.id,
          text: ask.text,
          options: ask.options ?? [],
          ...(ask.why ? { why: ask.why } : {}),
          ...(ask.rec ? { rec: ask.rec } : {}),
          ...(Array.isArray(ask.choices) ? { choices: ask.choices } : {}),
          ...(ask.changes ? { changes: ask.changes } : {}),
          ...(ask.links?.length ? { links: ask.links } : {}),
          at: ask.at,
          type: "question",
          role: roleKey(state),
        });
      }
    // #90: the pinned Agent asks entry's questions walk the Answer tab like any item's.
    for (const item of withAsks(state)) {
      if (item.stashed || item.status === "done") continue;
      const ref = item.general
        ? { id: item.id, number: item.number, title: item.title, general: true }
        : { id: item.id, number: item.number, title: item.title };
      if (HOLD_STATUSES.includes(item.status)) {
        // an agent's Waiting on Rigo hides it from him, so it shows as stuck with that agent.
        const onRigo = options.stuckWaiting === true ? waitingOnRigo(item) : null;
        if (onRigo)
          stuck.push({
            id: `${threadId}:${item.id}`,
            ...where,
            item: ref,
            since: onRigo.since,
            waiting: onRigo.reason,
          });
        held.push({
          id: `${threadId}:${item.id}`,
          ...where,
          item: ref,
          status: item.status,
          reason: item.hold?.reason ?? null,
          at: item.hold?.at ?? item.updatedAt ?? "",
        });
        continue;
      }
      const raised = item.blocked;
      // #74: a helper's question waits on its dev thread until escalated.
      const raisedType = raised ? typed(state, item, raised, "blocking") : null;
      if (raised && raisedType && !raised.answeredAt && !withDevThread(raised)) {
        const until = raised.snoozedUntil ? Date.parse(raised.snoozedUntil) : 0;
        if (until > nowMs)
          snoozedNeeds.push({
            id: `${threadId}:${item.id}`,
            ...where,
            item: ref,
            kind: raised.kind,
            where: whereFor(raised),
            text: raised.text,
            until: raised.snoozedUntil,
          });
        else if (raised.kind === "question" && whereFor(raised) === "phone")
          asks.push({
            id: `${threadId}:${item.id}`,
            ...where,
            item: ref,
            question: null,
            text: raised.text,
            options: raised.options ?? [],
            at: raised.at,
            ...raisedType,
          });
      }
      for (const card of item.comments ?? []) {
        if (card.kind !== "question" || card.answer || card.notPhoneAt || card.withdrawnAt)
          continue;
        if (withDevThread(card)) continue;
        if (!afterHandBack(item, card)) continue;
        const cardType = typed(state, item, card, "question");
        if (!cardType) continue;
        asks.push({
          id: `${threadId}:${item.id}:${card.id}`,
          ...where,
          item: ref,
          question: card.id,
          text: card.text,
          options: card.options ?? [],
          at: card.at,
          ...cardType,
        });
      }
      const since = options.stuck === true ? stuckSince(item, nowMs) : null;
      if (since) stuck.push({ id: `${threadId}:${item.id}`, ...where, item: ref, since });
      const summary = itemSummary(item);
      if (summary.toTest > 0)
        toTest.push({
          id: `${threadId}:${item.id}`,
          ...where,
          item: ref,
          toTest: summary.toTest,
          status: item.status,
        });
    }
  }
  withHistory(asks, workItems);
  withSettleKeys(asks);
  // Entry rules: a question merged into its twin is answered there, so it isn't walked twice.
  if (options.rules === true) {
    const twins = new Set(needs.flatMap((need) => need.alsoFrom ?? []).map(twinKey));
    for (let index = asks.length - 1; index >= 0; index -= 1)
      if (twins.has(twinKey(asks[index]))) asks.splice(index, 1);
  }
  // A chat's questions stay together, oldest first, so the Answer tab walks them in order.
  asks.sort((a, b) => a.threadId.localeCompare(b.threadId) || a.at.localeCompare(b.at));
  // Allow asks: the items a question names become links, as on Needs you.
  for (const ask of asks) {
    if (!ask.itemRefs) continue;
    const links = [...(ask.links ?? []), ...itemLinks(ask, ask)];
    delete ask.itemRefs;
    if (links.length) ask.links = links;
  }
  snoozedNeeds.sort((a, b) => a.until.localeCompare(b.until));
  held.sort((a, b) => b.at.localeCompare(a.at));
  stuck.sort((a, b) => a.since.localeCompare(b.since));
  const hotfixRow = (ticket) => ({
    id: ticket.id,
    app: ticket.app,
    title: ticket.title,
    who: ticket.who ?? null,
    state: ticket.state,
    waitingFor: ticket.waitingFor ?? null,
    at: ticket.updatedAt ?? ticket.createdAt ?? "",
    ...ticketDetail(ticket, chats),
  });
  const openHotfixes = (tickets ?? []).filter(
    (ticket) => ticket.type === "hotfix" && ticket.state !== "closed",
  );
  // A snoozed hot fix leaves Urgent for Everything else > Snoozed until its time or its next move.
  const hotfixes = openHotfixes.filter((ticket) => !ticketSnoozed(ticket, nowMs)).map(hotfixRow);
  const snoozedTickets = openHotfixes
    .filter((ticket) => ticketSnoozed(ticket, nowMs))
    .map((ticket) => ({ ...hotfixRow(ticket), until: ticket.snoozedUntil }))
    .sort((a, b) => a.until.localeCompare(b.until));
  return {
    needs,
    snoozed,
    // #95: the same Needs you number as the sidebar and the desktop home.
    count: listed.count,
    snoozedNeeds,
    // every entry put off with Later, with when it comes back.
    later: listed.later,
    asks,
    hotfixes,
    snoozedTickets,
    rowSnoozes: activeRowSnoozes(rowSnoozes, nowMs),
    toTest,
    // test cards, mockups and sheets waiting on Rigo's desk time (the review queue).
    review: reviewRows(workItems, chats, apps),
    held,
    ...(options.stuck === true ? { stuck } : {}),
    // The screens group Needs you by type in this order (the one constant, needTypes.mjs).
    typeOrder: NEED_ORDER,
    firstRoles: FIRST_ROLES,
  };
}

/**
 * Snoozes of Needs you rows the hub has no record of its own for (#2): a chat waiting on an
 * approval or a question, a chat's group of questions, a failed deploy. Keyed by the row
 * ("chat:<env>:<thread>", "asks:<thread>", "need:<id>"); each holds the row's time when snoozed,
 * so a row that changes after (a new question, a new approval) comes back by itself.
 */
export function activeRowSnoozes(rowSnoozes, nowMs) {
  return Object.entries(rowSnoozes ?? {})
    .filter(([, snooze]) => Date.parse(snooze.until) > nowMs)
    .map(([key, snooze]) => ({ key, ...snooze }))
    .sort((a, b) => a.until.localeCompare(b.until));
}

/** #99: the row snoozes, the phone's older ones (doc.phoneSnoozes) still read until they expire. */
export const rowSnoozesOf = (doc) => ({ ...doc?.phoneSnoozes, ...doc?.rowSnoozes });

const ROW_KEY = /^(chat|asks|need):[\w:.-]{1,200}$/;
const unexpired = (snoozes, nowMs, skip) =>
  Object.fromEntries(
    Object.entries(snoozes ?? {}).filter(
      ([key, snooze]) => key !== skip && Date.parse(snooze.until) > nowMs,
    ),
  );

/**
 * Snoozes (or, with `until` null or past, un-snoozes) one row (POST /fleet/snooze { row }).
 * Body: { key, until, rowAt, title, detail }. Rigo's alone. Expired snoozes are dropped on every
 * change; the row's older phone snooze goes with it.
 */
export function snoozeRow(doc, body, at) {
  if (body?.by === "agent") return { error: "Only Rigo snoozes." };
  const key = String(body?.key ?? "");
  if (!ROW_KEY.test(key)) return { error: "key is chat:…, asks:… or need:…" };
  const nowMs = Date.parse(at);
  const kept = unexpired(doc.rowSnoozes, nowMs, key);
  if (body.until !== null && body.until !== undefined) {
    const until = Date.parse(String(body.until));
    if (!Number.isFinite(until)) return { error: "until is a date and time, or null" };
    if (until > nowMs)
      kept[key] = {
        until: new Date(until).toISOString(),
        rowAt: String(body.rowAt ?? "").slice(0, 40),
        title: String(body.title ?? "").slice(0, 200),
        detail: String(body.detail ?? "").slice(0, 200),
        at,
      };
  }
  doc.rowSnoozes = kept;
  if (doc.phoneSnoozes) {
    const older = unexpired(doc.phoneSnoozes, nowMs, key);
    if (Object.keys(older).length > 0) doc.phoneSnoozes = older;
    else delete doc.phoneSnoozes;
  }
  return { snoozes: activeRowSnoozes(rowSnoozesOf(doc), nowMs) };
}
