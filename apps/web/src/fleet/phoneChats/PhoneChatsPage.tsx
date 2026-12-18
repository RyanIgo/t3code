import { ChevronRightIcon } from "lucide-react";

import { cn } from "~/lib/utils";

import { PhoneTopBar, useOpenChat } from "../phoneNow/phoneParts";
import { useFleetChats } from "../sidebar/FleetSidebar";
import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { useScreenNow } from "../useScreenNow";
import { timeAgo } from "../workItems/workItems";
import { type ChatBadge, recentChats } from "./phoneChats.logic";

const NONE_QUIET: ReadonlySet<string> = new Set();

const BADGE: Record<
  Exclude<ChatBadge, null>,
  { readonly label: string; readonly className: string }
> = {
  waiting: { label: "Waiting on you", className: "bg-warning/15 text-warning-foreground" },
  working: { label: "Running", className: "bg-info/15 text-info-foreground" },
};

/**
 * The phone's Chats tab, the chats this T3 knows from the same shells the left panel lists
 * (no hub reads of its own). A tap opens the chat; the phone's back comes here again.
 */
export function PhoneChatsPage() {
  const { chats, byKey } = useFleetChats(NONE_QUIET);
  const hub = useHubSidebar();
  const openChat = useOpenChat();
  const now = useScreenNow();
  const list = recentChats(chats, hub);
  const waiting = list.filter((entry) => entry.badge === "waiting").length;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PhoneTopBar
        title={<h1>Chats</h1>}
        detail={waiting > 0 ? `${waiting} waiting on you` : undefined}
      />
      <ul
        aria-label="Recent chats"
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain px-4 pt-2 pb-6"
      >
        {list.length === 0 ? (
          <li className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
            No chats yet on the machines this phone can reach.
          </li>
        ) : null}
        {list.map((entry) => {
          const title = byKey.get(entry.key)?.title ?? "A chat";
          const badge = entry.badge ? BADGE[entry.badge] : null;
          return (
            <li key={entry.key}>
              <button
                type="button"
                onClick={() => openChat(entry.threadId, entry.environmentId)}
                className="flex min-h-14 w-full cursor-pointer touch-manipulation items-center gap-2 rounded-xl border bg-card px-3 py-2 text-left active:bg-muted"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold">{title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[entry.app, timeAgo(entry.at, now)].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {badge ? (
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap",
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                ) : null}
                <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
