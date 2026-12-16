// Side panel agent cards: who works for each chat (item helpers, release helper, auditor,
// background tasks), what each is on and its state. Only records the hub already holds plus the
// machines' thread reports, never the activity log, and capped: every panel polls this. Pure.

import { releaseWords } from "./nextRelease.mjs";
import { needsYou, working } from "./chatSummary.mjs";

/** The most helpers a chat lists; the rest are a count. */
export const MAX_CREW = 5;
/** A finished helper or task still shows for this long, so a merge isn't gone in a blink. */
export const DONE_SHOWN_MS = 6 * 60 * 60_000;
/** A helper with no check-in for this long, and no run going, is no longer listed. */
export const STALE_MS = 3 * 24 * 60 * 60_000;
const MAX_TEXT = 70;

const ms = (value) => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
};
const clip = (text) => {
  const line = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!line) return null;
  return line.length > MAX_TEXT ? `${line.slice(0, MAX_TEXT - 1)}…` : line;
};

/** working / waiting / done from the machine's report; null when no machine reports the chat. */
export function runOf(place) {
  const thread = place?.thread;
  if (!thread) return null;
  if (thread.archivedAt || thread.deletedAt) return "done";
  if (needsYou(thread)) return "waiting";
  return working(thread) ? "working" : "idle";
}

const ORDER = { working: 0, waiting: 1, done: 2 };

/**
 * The crew of chat `threadId`. `threads` is threadIndex(reports) (thread id → { thread, … }),
 * `children` the child thread ids per parent (childThreads), `work` the desk roles, `auditor` the
 * auditor chat. Returns { crew: [...], more } with at most MAX_CREW entries, working first.
 */
export function chatCrew({ threadId, state, threads, children, work, auditor, nowMs }) {
  const byThread = new Map();
  const titleOf = (id) => clip(threads?.get(id)?.thread?.title);
  const seenAt = new Map();
  const put = (id, entry, at = 0) => {
    if (!id || id === threadId) return;
    const seen = byThread.get(id);
    // One line per chat: a working claim beats a waiting one beats done; on a tie, the item it
    // checked in on last (a helper moves between items).
    if (seen && ORDER[seen.state] < ORDER[entry.state]) return;
    if (seen && ORDER[seen.state] === ORDER[entry.state] && (seenAt.get(id) ?? 0) >= at) return;
    seenAt.set(id, at);
    // Empty fields are left out: every panel polls this summary.
    const member = { thread: id, title: titleOf(id), ...entry };
    for (const key of ["title", "item", "on"]) if (member[key] === null) delete member[key];
    byThread.set(id, member);
  };

  for (const item of state?.items ?? []) {
    if (item.stashed || item.general) continue;
    const helpers = [item.helper, ...(item.helpers ?? [])].filter((entry) => entry?.thread);
    for (const helper of helpers) {
      const run = runOf(threads?.get(helper.thread));
      const last = ms(helper.lastAt) ?? 0;
      const finished = item.status === "done" || item.progress?.stage === "merged";
      let status;
      if (run === "working") status = "working";
      else if (finished || run === "done") status = "done";
      else status = "waiting";
      if (status === "done" && nowMs - last > DONE_SHOWN_MS) continue;
      if (status === "waiting" && nowMs - last > STALE_MS) continue;
      put(
        helper.thread,
        {
          kind: "helper",
          item: item.number,
          on: clip(helper.part ? `${item.title} (${helper.part})` : item.title),
          state: status,
        },
        last,
      );
    }
  }

  for (const batch of state?.batches ?? []) {
    const id = batch.releaseHelper?.thread;
    if (!id) continue;
    const run = runOf(threads?.get(id));
    const open = batch.status === "approved";
    const since = nowMs - (ms(batch.releaseHelper.at) ?? 0);
    if (run !== "working" && since > (open ? STALE_MS : DONE_SHOWN_MS)) continue;
    put(id, {
      kind: "release",
      item: null,
      on: releaseWords(state, `Release batch #${batch.number}`),
      state: run === "working" ? "working" : open && run !== "done" ? "waiting" : "done",
    });
  }

  if (auditor) {
    const checks = (state?.items ?? []).filter(
      (item) =>
        item.kind === "plumbing" && item.check && !item.check.audit && item.status !== "done",
    );
    if (checks.length > 0)
      put(auditor, {
        kind: "auditor",
        item: checks[0].number,
        on: clip(
          `Checking ${checks.map((item) => `#${item.number}`).join(", ")} ${checks.length === 1 ? checks[0].title : ""}`,
        ),
        state: runOf(threads?.get(auditor)) === "working" ? "working" : "waiting",
      });
  }

  const tasks = new Set(children?.get(threadId) ?? []);
  for (const [id, entry] of Object.entries(work ?? {}))
    if (entry?.role === "helper" && entry.parent === threadId) tasks.add(id);
  for (const id of tasks) {
    if (byThread.has(id)) continue;
    const place = threads?.get(id);
    const run = runOf(place);
    if (run === null) continue;
    const thread = place.thread;
    const done = run === "done" || run === "idle";
    const at = ms(thread.latestRunCompletedAt ?? thread.updatedAt) ?? 0;
    if (done && nowMs - at > DONE_SHOWN_MS) continue;
    put(id, { kind: "task", item: null, on: null, state: done ? "done" : run });
  }

  const crew = [...byThread.values()].toSorted((a, b) => ORDER[a.state] - ORDER[b.state]);
  return { crew: crew.slice(0, MAX_CREW), more: Math.max(0, crew.length - MAX_CREW) };
}

/**
 * Parent thread id → its child thread ids, from the machines' reports (delegated tasks and
 * subagent chats; forks are copies of the chat, not helpers).
 */
export function childThreads(threads) {
  const out = new Map();
  for (const [id, place] of threads ?? []) {
    const thread = place?.thread;
    const parent = thread?.lineage?.parentThreadId ?? thread?.delegatedFrom?.threadId ?? null;
    if (!parent || parent === id) continue;
    if (thread.lineage?.relationshipToParent === "fork" && !thread.delegatedFrom) continue;
    if (!out.has(parent)) out.set(parent, []);
    out.get(parent).push(id);
  }
  return out;
}

/**
 * The dev thread a chat works for: its desk role's parent, the chat that spawned it, or the chat
 * whose items name it as helper. Null when none says so.
 */
export function parentChat(threadId, { workItems, threads, work }) {
  const role = work?.[threadId];
  if (role?.parent && role.parent !== threadId) return role.parent;
  const thread = threads?.get(threadId)?.thread;
  const spawned = thread?.lineage?.parentThreadId ?? thread?.delegatedFrom?.threadId ?? null;
  if (spawned && spawned !== threadId) return spawned;
  for (const [owner, state] of Object.entries(workItems ?? {})) {
    if (owner === threadId) continue;
    for (const item of state?.items ?? [])
      if (
        item.helper?.thread === threadId ||
        (item.helpers ?? []).some((entry) => entry?.thread === threadId)
      )
        return owner;
  }
  return null;
}
