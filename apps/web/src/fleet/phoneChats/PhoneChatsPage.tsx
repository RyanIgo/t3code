import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { ChevronRightIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { shouldCreateNewThreadInCurrentProject } from "~/components/Sidebar.logic";
import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { useHandleNewThread } from "~/hooks/useHandleNewThread";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { startNewThreadFromContext } from "~/lib/chatThreadActions";
import { cn } from "~/lib/utils";

import { PhoneTopBar, useOpenChat } from "../phoneNow/phoneParts";
import { useFleetChats } from "../sidebar/FleetSidebar";
import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { type PinnedThreadRef, usePinnedChats } from "../sidebar/pinnedChats";
import { useScreenNow } from "../useScreenNow";
import { timeAgo } from "../workItems/workItems";
import { type ChatBadge, type RecentChat, phoneChatList } from "./phoneChats.logic";

const NONE_QUIET: ReadonlySet<string> = new Set();

const BADGE: Record<
  Exclude<ChatBadge, null>,
  { readonly label: string; readonly className: string }
> = {
  waiting: { label: "Waiting on you", className: "bg-warning/15 text-warning-foreground" },
  working: { label: "Running", className: "bg-info/15 text-info-foreground" },
};

/**
 * The panel header's new-chat button without the panel: one open project starts there,
 * several open the "New thread in" picker.
 */
function useStartPlainChat() {
  const context = useHandleNewThread();
  const groups = useSidebarProjectGroups();
  const open = pickableProjectGroups(groups).length;
  return () => {
    if (!shouldCreateNewThreadInCurrentProject(false, open, groups.length)) {
      openCommandPalette({ open: "new-thread-in" });
      return;
    }
    void startNewThreadFromContext({
      activeDraftThread: context.activeDraftThread,
      activeThread: context.activeThread ?? undefined,
      defaultProjectRef: context.defaultProjectRef,
      handleNewThread: context.handleNewThread,
    }).then((started) => {
      if (!started) openCommandPalette({ open: "new-thread-in" });
    });
  };
}

const SHEET_ROW =
  "flex min-h-12 w-full cursor-pointer touch-manipulation items-center rounded-lg border bg-card px-3 text-left text-base font-medium active:bg-muted";

function ChatRowMore(props: {
  readonly title: string;
  readonly pinned: boolean;
  readonly onPin: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="icon-xl"
        aria-label={`More for ${props.title}`}
        className="shrink-0 touch-manipulation"
        onClick={() => setOpen(true)}
      >
        <EllipsisIcon />
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetPopup side="bottom" variant="phone" className="max-h-[80dvh] overscroll-contain">
          <div className="flex flex-col gap-2 overflow-y-auto p-4 pb-safe">
            <h3 className="min-h-8 truncate pe-10 text-base font-semibold">{props.title}</h3>
            <button
              type="button"
              className={SHEET_ROW}
              onClick={() => {
                setOpen(false);
                props.onPin();
              }}
            >
              {props.pinned ? "Unpin" : "Pin to the top"}
            </button>
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}

/**
 * The phone's Chats tab, the chats this T3 knows from the same shells the left panel lists
 * (no hub reads of its own). A tap opens the chat; the phone's back comes here again.
 */
export function PhoneChatsPage() {
  const { chats, byKey } = useFleetChats(NONE_QUIET);
  const hub = useHubSidebar();
  const openChat = useOpenChat();
  const now = useScreenNow();
  const { pins, pin, unpin } = usePinnedChats();
  const startChat = useStartPlainChat();
  const { pinned, recent } = phoneChatList(chats, hub, pins);
  const waiting = [...pinned, ...recent].filter((entry) => entry.badge === "waiting").length;
  const row = (entry: RecentChat, isPinned: boolean) => {
    const title = byKey.get(entry.key)?.title ?? "A chat";
    const badge = entry.badge ? BADGE[entry.badge] : null;
    const ref: PinnedThreadRef = { environmentId: entry.environmentId, threadId: entry.threadId };
    return (
      <li key={entry.key} className="flex items-center gap-1 rounded-xl border bg-card">
        <button
          type="button"
          onClick={() => openChat(entry.threadId, entry.environmentId)}
          className="flex min-h-14 min-w-0 flex-1 cursor-pointer touch-manipulation items-center gap-2 rounded-xl py-2 ps-3 text-left active:bg-muted"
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
        <ChatRowMore
          title={title}
          pinned={isPinned}
          onPin={() => void (isPinned ? unpin(ref) : pin(ref))}
        />
      </li>
    );
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PhoneTopBar
        title={<h1>Chats</h1>}
        detail={waiting > 0 ? `${waiting} waiting on you` : undefined}
        end={
          <Button size="lg" className="h-11 shrink-0 touch-manipulation" onClick={startChat}>
            <PlusIcon />
            New chat
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-2 pb-6">
        {pinned.length > 0 ? (
          <section aria-label="Pinned chats" className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Pinned
            </h2>
            <ul className="flex flex-col gap-2">{pinned.map((entry) => row(entry, true))}</ul>
          </section>
        ) : null}
        <section aria-label="Recent chats" className="flex flex-col gap-2">
          {pinned.length > 0 ? (
            <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Recent
            </h2>
          ) : null}
          <ul className="flex flex-col gap-2">
            {recent.length === 0 && pinned.length === 0 ? (
              <li className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
                No chats yet on the machines this phone can reach.
              </li>
            ) : null}
            {recent.map((entry) => row(entry, false))}
          </ul>
        </section>
      </div>
    </div>
  );
}
