import type { HubSidebar } from "../sidebar/fleetSidebarData";
import type { PinnedThreadRef } from "../sidebar/pinnedChats";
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
 * The phone's Chats tab. Pinned chats first, in the pin order the panel keeps, then every
 * other chat newest activity first, capped so a long history stays a short list. Each row
 * carries its repo and whether it waits on Rigo or is working.
 */
export function phoneChatList(
  chats: ReadonlyArray<FleetChat>,
  hub: HubSidebar | null,
  pins: ReadonlyArray<PinnedThreadRef>,
  limit = 40,
): { readonly pinned: RecentChat[]; readonly recent: RecentChat[] } {
  const placed = hubThreads(hub);
  const rows = chats.map((chat): RecentChat => ({
    key: chat.key,
    threadId: chat.threadId,
    environmentId: chat.environmentId,
    app: placed.get(hubKey(chat.environmentId, chat.threadId))?.app ?? null,
    badge: badgeOf(chat, hub),
    at: chat.at,
  }));
  const pinned = pins.flatMap((pin) => {
    const row = rows.find(
      (entry) => entry.environmentId === pin.environmentId && entry.threadId === pin.threadId,
    );
    return row ? [row] : [];
  });
  const recent = rows
    .filter((row) => !pinned.includes(row))
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
  return { pinned, recent };
}
