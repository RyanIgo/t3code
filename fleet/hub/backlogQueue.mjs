// #15: backlog items queued on an agent chat (`queuedFor`) are handed over when that chat is idle
// and has no Work Item at Agent working: a Work Item on the chat, the item to Now, one "do it
// next" wake. One handover at a time per chat. Pure: (doc, reported threads, time) -> changes.

import { needsYou, working } from "./chatSummary.mjs";
import { queuedOn } from "./projects.mjs";
import { changeItems, tellAgent } from "./workItems.mjs";

/** How long a chat sits idle before the hub hands it queued work (as the stale-ask backstop). */
export const HANDOVER_IDLE_MS = 2 * 60_000;

/** What a backlog kind becomes as a Work Item. */
const ITEM_TYPE = { error: "bug", update: "feature", feedback: "fix", idea: "feature" };

const time = (value) => {
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(ms) ? null : ms;
};

/** The chat is reported, not archived, not running or asking, and has been quiet a while. */
export function chatIdle(thread, nowMs) {
  if (!thread || thread.archivedAt || thread.deletedAt) return false;
  if (needsYou(thread) || working(thread)) return false;
  const quietSince = time(thread.latestRunCompletedAt) ?? time(thread.updatedAt);
  return quietSince !== null && nowMs - quietSince >= HANDOVER_IDLE_MS;
}

/** The chat already has work of its own: a Work Item at Agent working (not stashed). */
export function chatBusy(state) {
  return (state?.items ?? []).some((item) => item.status === "agent" && !item.stashed);
}

/**
 * The chats due a handover now, each with the backlog item it gets: `[{ threadId, item }]`.
 * `threads` maps a thread id to what its machine reported; a chat nobody reported is skipped,
 * and `canWake(threadId)` (the hub: its machine collects wakes) must say yes.
 */
export function handoversDue(doc, threads, nowMs, canWake = () => true) {
  const chats = new Set(
    Object.values(doc.backlog ?? {})
      .map((item) => item.queuedFor?.threadId)
      .filter(Boolean),
  );
  const due = [];
  for (const threadId of chats) {
    const work = doc.work?.[threadId];
    if (!work?.role) continue;
    if (!canWake(threadId) || !chatIdle(threads.get(threadId), nowMs)) continue;
    if (chatBusy(doc.workItems?.[threadId])) continue;
    const [item] = queuedOn(doc, threadId);
    if (item && item.app === work.app) due.push({ threadId, item });
  }
  return due;
}

/** What the chat's agent is told when the hub hands it a queued item. */
export function handoverMessage(item, workItem) {
  return [
    `[Hub] You're free, so here is the next item Rigo queued for you on the ${item.app} backlog. Do it next; it doesn't interrupt anything.`,
    "",
    item.title,
    "",
    `It's Work Item #${workItem.number} on this chat. Read it with \`node ~/.claude/skills/dev-desk/desk.mjs items show\` and follow the Work Items loop in the dev-desk skill.`,
  ].join("\n");
}

/**
 * Hands one queued item to one chat (from handoversDue): creates the Work Item at Agent working,
 * moves the backlog item to Now with the chat's agent, clears its queue mark and plans the wake.
 * Edits `doc`; returns `{ workItem }`, or `{ error }` when the chat or item changed meanwhile.
 */
export function handOver(doc, threadId, backlogId, at, id) {
  const item = doc.backlog?.[backlogId];
  const work = doc.work?.[threadId];
  if (!item || item.queuedFor?.threadId !== threadId) return { error: "no longer queued here" };
  if (!work?.role || work.app !== item.app) return { error: "not an agent of this repo" };
  if (item.lane === "parked" || item.lane === "done") return { error: "parked or done" };
  if (chatBusy(doc.workItems?.[threadId])) return { error: "the chat is busy" };
  doc.workItems ??= {};
  const created = changeItems(
    doc.workItems[threadId],
    {
      op: "create",
      type: ITEM_TYPE[item.kind] ?? "feature",
      title: item.title,
      details: `Queued by Rigo from the ${item.app} backlog (${item.kind}${item.source ? `, from ${item.source}` : ""}). Handed over by the hub when this chat went idle.`,
      link: item.link ?? null,
    },
    { at, by: "hub", id },
  );
  if (created.error) return created;
  const { state } = created;
  const workItem = state.items.find((entry) => entry.id === created.item.id);
  workItem.status = "agent";
  workItem.handedAt = at;
  workItem.fromBacklog = { app: item.app, id: item.id };
  // The agent is told once, by the wake below; the hub's change wake doesn't repeat it.
  state.toldVersion = state.humanVersion;
  tellAgent(state, handoverMessage(item, workItem), "next", { at, id: `handover-${id}` });
  doc.workItems[threadId] = state;
  const moved = { ...item, lane: "now", agent: work.role, updatedAt: at };
  if (item.lane !== "now") delete moved.rank;
  delete moved.queuedFor;
  moved.handedTo = { threadId, workItem: workItem.id, number: workItem.number, at };
  doc.backlog[item.id] = moved;
  return { workItem };
}

/** Does every handover due now on `doc` (one per chat). Returns what was handed over. */
export function planHandovers(doc, threads, at, newId, canWake = () => true) {
  const done = [];
  for (const { threadId, item } of handoversDue(doc, threads, Date.parse(at), canWake)) {
    const result = handOver(doc, threadId, item.id, at, newId());
    if (!result.error)
      done.push({ threadId, backlogId: item.id, workItem: result.workItem.number });
  }
  return done;
}
