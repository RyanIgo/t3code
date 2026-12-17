// A dev thread never sits idle on New items (the rule is in the dev-desk skill): idle for 10 minutes
// with untouched New items and no helper running, it is told once to start them or ask. Not again
// until something on that list changes. Later mode is left alone. Pure.

import * as NodeCrypto from "node:crypto";

import { childThreads } from "./chatCrew.mjs";
import { wakeWaiting } from "./findingRoutes.mjs";
import { helperThreads } from "./itemRuns.mjs";
import { AGENT_MODES, recordOfChat } from "./records.mjs";
import { idle } from "./staleAsks.mjs";
import { itemSummary, modeOf, queueWake } from "./workItems.mjs";

export const IDLE_ITEMS_MS = 10 * 60_000;

const ms = (value) => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
};

/** The New items nobody has started and nothing holds up. */
export const untouchedItems = (state) =>
  (state?.items ?? []).filter(
    (item) =>
      (item.status === "added" || item.status === "sorted") &&
      !item.stashed &&
      !itemSummary(item).needsYou,
  );

/**
 * What the list is now. The agent's own notes and its sorting leave it the same, so answering the
 * wake with a note never brings the next one.
 */
const listKey = (items) =>
  NodeCrypto.createHash("sha1")
    .update(
      JSON.stringify(
        items.map((item) => [
          item.id,
          item.title,
          item.details ?? null,
          (item.comments ?? []).filter((comment) => comment.by !== "agent").length,
        ]),
      ),
    )
    .digest("base64url")
    .slice(0, 16);

/** A repo agent's chat, or an open ticket's (its own dev thread); never a helper or a plain chat. */
function isDevThread(doc, threadId) {
  const work = doc.work?.[threadId];
  if (work?.role === "helper" || work?.role === "auditor") return false;
  return (
    AGENT_MODES.includes(work?.role) ||
    recordOfChat(doc, threadId)?.current === true ||
    Object.values(doc.tickets ?? {}).some(
      (ticket) => ticket?.agent === threadId && ticket.state !== "closed",
    )
  );
}

function helperRunning(state, threadId, threads, children) {
  const ids = new Set([
    ...(state.items ?? []).flatMap(helperThreads),
    ...(state.batches ?? []).map((batch) => batch.releaseHelper?.thread).filter(Boolean),
    ...(children.get(threadId) ?? []),
  ]);
  ids.delete(threadId);
  return [...ids].some((id) => {
    const thread = threads.get(id)?.thread;
    return Boolean(thread) && !thread.archivedAt && !thread.deletedAt && !idle(thread);
  });
}

/**
 * The untouched items to tell this chat about now, or null. `threads` is threadIndex(reports),
 * `children` its childThreads, `collectedMs(threadId)` when its machine last took a hub message.
 */
export function idleItemsDue(doc, threadId, { threads, children, nowMs, collectedMs = () => 0 }) {
  const state = doc.workItems?.[threadId];
  if (!state?.items || modeOf(state.mode) === "later") return null;
  const items = untouchedItems(state);
  if (items.length === 0 || state.idleWoke?.key === listKey(items)) return null;
  const thread = threads.get(threadId)?.thread;
  if (!thread || thread.archivedAt || thread.deletedAt || !idle(thread)) return null;
  // Put away in T3: Rigo doesn't want it running.
  if (thread.settledOverride === "settled" || ms(thread.snoozedUntil) > nowMs) return null;
  const quietSince = Math.max(
    ms(thread.latestRunCompletedAt ?? thread.updatedAt),
    collectedMs(threadId),
    ...items.map((item) => ms(item.updatedAt ?? item.createdAt)),
  );
  if (nowMs - quietSince < IDLE_ITEMS_MS || wakeWaiting(state, nowMs)) return null;
  if (!isDevThread(doc, threadId) || helperRunning(state, threadId, threads, children)) return null;
  return items;
}

/** The chats due it now. `canWake(threadId)`: its machine collects the hub's messages. */
export function idleItemsChats(doc, threads, options) {
  const children = childThreads(threads);
  return Object.keys(doc.workItems ?? {}).filter(
    (threadId) =>
      options.canWake(threadId) && idleItemsDue(doc, threadId, { ...options, threads, children }),
  );
}

/** Queues the one message on `doc` and remembers the list it was about. Returns whether it did. */
export function planIdleItems(doc, threadId, threads, options, at) {
  const items = idleItemsDue(doc, threadId, {
    ...options,
    threads,
    children: childThreads(threads),
  });
  if (!items) return false;
  const state = doc.workItems[threadId];
  state.idleWoke = { at, key: listKey(items) };
  queueWake(state, {
    id: `fleet-wake:idle-${threadId}-${ms(at)}`,
    at,
    mode: "queue",
    kind: "idle-items",
    text: [
      `[Hub] This chat has been idle for 10 minutes with ${items.length === 1 ? "a New item" : `${items.length} New items`} nobody has started:`,
      ...items.map((item) => `- #${item.number} ${item.title}`),
      "",
      "Start them now (yourself, or with helpers in Realtime), or `items ask` the one question that holds an item up. If one is already finished, record that; if it must wait, set it waiting or parked with the reason. You're told once for this list.",
    ].join("\n"),
  });
  return true;
}
