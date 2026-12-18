import type { HubSidebar } from "../sidebar/fleetSidebarData";
import { type FleetChat, hubKey, hubThreads, nowReason } from "../sidebar/fleetSidebar.logic";

export type ChatBadge = "waiting" | "working" | null;

export interface RecentChat {
  readonly key: string;
  readonly threadId: string;
  readonly environmentId: string;
  /** The repo the hub files it under; null before the hub has placed it. */
  readonly app: string | null;
  readonly badge: ChatBadge;
  readonly at: string;
}

/** Waiting on Rigo outranks working: an approval or a question stops the chat until he answers. */
function badgeOf(chat: FleetChat, hub: HubSidebar | null): ChatBadge {
  const reason = nowReason(chat, hubThreads(hub).get(hubKey(chat.environmentId, chat.threadId)));
  if (reason === "approval" || reason === "question" || reason === "waiting" || reason === "ticket")
    return "waiting";
  if (chat.status === "working" || chat.status === "preparing") return "working";
  return null;
}

/**
 * The phone's Chats tab. Every chat, newest activity first, each with its repo and
 * whether it waits on Rigo or is working; capped so a long history stays a short list.
 */
export function recentChats(
  chats: ReadonlyArray<FleetChat>,
  hub: HubSidebar | null,
  limit = 40,
): RecentChat[] {
  const placed = hubThreads(hub);
  return chats
    .map((chat) => ({
      key: chat.key,
      threadId: chat.threadId,
      environmentId: chat.environmentId,
      app: placed.get(hubKey(chat.environmentId, chat.threadId))?.app ?? null,
      badge: badgeOf(chat, hub),
      at: chat.at,
    }))
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}
