/**
 * Fleet fork (#8): which chat of an agent type to talk to. Archived, never-reported or a day quiet
 * is not live and gets nothing; of the live ones, running wins, then online, then the newest.
 */

export interface PresenceChat {
  readonly threadId: string;
  readonly state?: string | undefined;
  readonly title?: string | null | undefined;
  readonly machine?: string | null | undefined;
  readonly environmentId?: string | null | undefined;
  readonly seenAt?: string | null | undefined;
  readonly archived?: boolean | undefined;
  readonly running?: boolean | undefined;
}

/** A machine quiet this long has its chats skipped. */
const QUIET_MS = 24 * 60 * 60 * 1000;
/** A machine heard from this recently is online (the hub's own offline mark is 5 minutes). */
const ONLINE_MS = 5 * 60 * 1000;

export type ChatLife = "live" | "archived" | "quiet" | "unknown";

export function chatLife(chat: PresenceChat, nowMs: number): ChatLife {
  if (chat.archived) return "archived";
  // A hub from before presence sends no `seenAt` at all: trust its chats as before.
  if (chat.seenAt === undefined) return "live";
  const seen = chat.seenAt ? Date.parse(chat.seenAt) : Number.NaN;
  if (Number.isNaN(seen)) return "unknown";
  return nowMs - seen > QUIET_MS ? "quiet" : "live";
}

const rank = (chat: PresenceChat, nowMs: number) => {
  const seen = chat.seenAt ? Date.parse(chat.seenAt) : 0;
  return (
    (chat.running ? 8 : 0) +
    (nowMs - seen <= ONLINE_MS ? 4 : 0) +
    (chat.state === "waiting" || chat.state === "working" ? 2 : 0)
  );
};

/** The live chats, best first; ties keep the hub's order (newest first). */
export function liveChats<T extends PresenceChat>(
  chats: ReadonlyArray<T>,
  nowMs: number,
): ReadonlyArray<T> {
  return chats
    .map((chat, index) => ({ chat, index, score: rank(chat, nowMs) }))
    .filter((entry) => chatLife(entry.chat, nowMs) === "live")
    .toSorted((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.chat);
}

/** The chat to message for an agent type, or null when none is live. */
export const bestChat = <T extends PresenceChat>(chats: ReadonlyArray<T>, nowMs: number) =>
  liveChats(chats, nowMs)[0] ?? null;

/** "'Precon: bids split' on igo-dell" — which chat, in words. */
export function chatWhere(chat: Pick<PresenceChat, "threadId" | "title" | "machine">): string {
  const title = chat.title?.trim() ? `'${chat.title.trim()}'` : `chat ${chat.threadId.slice(0, 8)}`;
  return chat.machine ? `${title} on ${chat.machine}` : title;
}
