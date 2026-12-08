import type { WorkItem } from "../workItems/workItems";
import type { Agent, BacklogItem, BacklogLane } from "../phoneRepos/phoneReposData";

/**
 * Fleet fork (#11 pass 2): the desktop repo page's rules, kept pure so they can be tested. The
 * repo's open Work Items (Rigo's first, the agent's muted last), and moving backlog items.
 */

/** Rigo's move first, then new, then waiting and parked; the agent's (muted, #10) last. */
const MOVE_ORDER: Record<WorkItem["summary"]["move"], number> = {
  you: 0,
  new: 1,
  waiting: 2,
  parked: 3,
  agent: 4,
  done: 5,
};

export interface RepoItemRow {
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly chat: string | null;
  readonly item: WorkItem;
  /** #10: the agent has it, nothing for Rigo to do; shown greyed. */
  readonly muted: boolean;
}

/**
 * A repo's open Work Items across its chats: not done, not stashed. Rigo's move first, the
 * agent's last, newest first inside each.
 */
export function repoWorkItems(
  chats: ReadonlyArray<{
    readonly threadId: string;
    readonly environmentId: string | null;
    readonly chat: string | null;
    readonly items: ReadonlyArray<WorkItem>;
  }>,
): ReadonlyArray<RepoItemRow> {
  return chats
    .flatMap((chat) =>
      chat.items
        .filter((item) => !item.stashed && item.status !== "done" && item.summary.move !== "done")
        .map((item) => ({
          threadId: chat.threadId,
          environmentId: chat.environmentId,
          chat: chat.chat,
          item,
          muted: item.summary.move === "agent",
        })),
    )
    .toSorted(
      (a, b) =>
        Number(b.item.summary.needsYou) - Number(a.item.summary.needsYou) ||
        MOVE_ORDER[a.item.summary.move] - MOVE_ORDER[b.item.summary.move] ||
        b.item.updatedAt.localeCompare(a.item.updatedAt),
    );
}

/** The lanes an item can be moved to from the desktop page; Done is the agent's or a ticket's. */
export const MOVABLE_LANES: ReadonlyArray<BacklogLane> = ["now", "next", "later", "parked"];

/**
 * A lane's ids with one item moved up (-1) or down (+1); null when it can't move that way.
 */
export function nudged(
  lane: ReadonlyArray<Pick<BacklogItem, "id">>,
  id: string,
  by: -1 | 1,
): ReadonlyArray<string> | null {
  const ids = lane.map((item) => item.id);
  const at = ids.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next.splice(at, 1);
  next.splice(to, 0, id);
  return next;
}

/**
 * #15: a lane's ids with `id` dropped before `before` (null: at the end). `id` may come from
 * another lane. Null when nothing would change.
 */
export function droppedOrder(
  lane: ReadonlyArray<Pick<BacklogItem, "id">>,
  id: string,
  before: string | null,
): ReadonlyArray<string> | null {
  const ids = lane.map((item) => item.id);
  if (before === id) return null;
  const rest = ids.filter((entry) => entry !== id);
  const at = before === null ? rest.length : rest.indexOf(before);
  const next = [...rest];
  next.splice(at < 0 ? rest.length : at, 0, id);
  return next.join("\n") === ids.join("\n") ? null : next;
}

export interface QueuedRow {
  readonly id: string;
  readonly title: string;
  readonly at: string;
  readonly threadId: string;
}

/** #15: what is queued on an agent, across its chats, oldest first (the hand-over order). */
export function agentQueue(agent: Pick<Agent, "chats">): ReadonlyArray<QueuedRow> {
  const seen = new Set<string>();
  return agent.chats
    .flatMap((chat) => (chat.queued ?? []).map((entry) => ({ ...entry, threadId: chat.threadId })))
    .filter((entry) => !seen.has(entry.id) && Boolean(seen.add(entry.id)))
    .toSorted((a, b) => a.at.localeCompare(b.at));
}

/** #15: the agent (by name) an item is queued on, from the roster; null when not queued. */
export function queuedAgentName(
  roster: ReadonlyArray<Pick<Agent, "name" | "chats">>,
  item: Pick<BacklogItem, "queuedFor">,
): string | null {
  const threadId = item.queuedFor?.threadId;
  if (!threadId) return null;
  return (
    roster.find((agent) => agent.chats.some((chat) => chat.threadId === threadId))?.name ??
    "an agent"
  );
}
