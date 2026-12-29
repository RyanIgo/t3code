import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  CircleHelpIcon,
  FolderGit2Icon,
  HouseIcon,
  ListChecksIcon,
  MessageSquareIcon,
} from "lucide-react";
import { type ReactNode, useEffect } from "react";

import { useSidebar } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";

import { showHomeChats } from "../desktopHome/homeSidebar";
import { useWaitingCount } from "../meList/waitingCount";
import { lastOpenedChat } from "../opening/lastOpenedChat";
import { useOpenReposPanel } from "../phoneHome/PhoneHome";
import { useFleetSidebarView } from "../sidebar/FleetSidebar";
import { isChatPopup } from "../chatPopup/chatPopupMode";
import { useReleaseFlag } from "../releaseFlags";
import { claimBottom } from "./bottomArea";
import { usePhoneFixes } from "./phoneFixes";
import { isChatAddress, PHONE_ITEMS_TAB_FLAG, phoneTab } from "./phoneTabs";
import { usePhoneTyping } from "./usePhoneTyping";

/** Set on <html> while the bar shows, so full-height screens leave room for it (index.css). */
const ROOM_ATTRIBUTE = "data-fleet-tabbar";
/** The bar already covers the home-indicator area, so the composer above it adds no room for it. */
const SNUG_ATTRIBUTE = "data-fleet-tabbar-snug";

/**
 * Fleet fork: on a phone, a bottom bar with Now · Answer · Repos · Chat, so pages and chats are one
 * tap apart without the slide-in menu (which stays for the full chat list). Now and Answer are the
 * phone's own pages (#2); Machines, pull requests and settings open from Now's menu.
 */
export function PhoneTabBar() {
  const { isMobile, setOpenMobile } = useSidebar();
  const { setView, onHub } = useFleetSidebarView();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const threads = useVisibleThreadShells();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const openRepos = useOpenReposPanel();
  // The badge is the one list's number, the same as Me, and the only number on the bar.
  const badge = useWaitingCount();
  const typing = usePhoneTyping();
  const fixes = usePhoneFixes();
  const itemsTab = useReleaseFlag(PHONE_ITEMS_TAB_FLAG);
  // In a chat the composer owns the bottom, however the chat was opened; Quick look's
  // frame is a chat too, under the bar the page already shows.
  const composerOwns = fixes && (isChatPopup || isChatAddress(pathname));
  const shown = isMobile && onHub && !typing && !composerOwns;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the page CSS to leave room for the bar while it shows
  useEffect(() => {
    if (!shown) return;
    // "svh" also shortens the phone chat column (h-svh), so its send row clears the bar.
    const root = document.documentElement;
    root.setAttribute(ROOM_ATTRIBUTE, "svh");
    root.setAttribute(SNUG_ATTRIBUTE, "");
    // The bar is the bottom area, so toasts sit above it.
    const release = fixes ? claimBottom("tabbar", "var(--fleet-tabbar-height)") : null;
    return () => {
      root.removeAttribute(ROOM_ATTRIBUTE);
      root.removeAttribute(SNUG_ATTRIBUTE);
      release?.();
    };
  }, [shown, fixes]);

  if (!shown) return null;
  const active = phoneTab(pathname, itemsTab);
  const go = (to: () => void) => () => {
    setOpenMobile(false);
    to();
  };
  const lastChat = lastOpenedChat(threads, visits);
  const tab = (
    id: string,
    label: string,
    icon: ReactNode,
    onClick: () => void,
    badge: { readonly count: number; readonly className: string } | null = null,
  ) => (
    <button
      key={id}
      type="button"
      aria-current={active === id ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 text-2xs font-medium [&_svg]:size-5",
        active === id ? "text-primary" : "text-muted-foreground",
      )}
    >
      <span className="relative">
        {icon}
        {badge && badge.count > 0 ? (
          <span
            className={cn(
              "absolute -top-1.5 -right-2.5 min-w-4 rounded-full px-1 text-3xs leading-4 font-semibold text-white",
              badge.className,
            )}
          >
            {badge.count}
          </span>
        ) : null}
      </span>
      {label}
    </button>
  );
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 flex h-(--fleet-tabbar-height) border-t bg-background pb-safe"
    >
      {/* #95: Home, the computer's list. */}
      {tab(
        "now",
        "Home",
        <HouseIcon />,
        go(() => {
          // Home also puts the drawer back on the side panel after All chats.
          showHomeChats(false);
          void navigate({ to: "/hub/$page", params: { page: "overview" } });
        }),
        { count: badge, className: "bg-destructive" },
      )}
      {tab(
        "answer",
        "Answer",
        <CircleHelpIcon />,
        go(() => void navigate({ to: "/hub/$page", params: { page: "answer" } })),
      )}
      {tab(
        "repos",
        "Repos",
        <FolderGit2Icon />,
        // #95: the Repos board retired; the left panel's repo list covers it.
        openRepos,
      )}
      {itemsTab
        ? tab(
            "items",
            "Items",
            <ListChecksIcon />,
            go(() => {
              // The Work Items of the chat last open; with none yet, the Chats list to pick one.
              if (lastChat)
                void navigate({
                  to: "/hub/$page",
                  params: { page: "items" },
                  search: { thread: lastChat.id, env: lastChat.environmentId },
                });
              else void navigate({ to: "/hub/$page", params: { page: "chats" } });
            }),
          )
        : null}
      {tab(
        "chat",
        fixes ? "Chats" : "Chat",
        <MessageSquareIcon />,
        go(() => {
          // The Chats list, not a jump to the last chat.
          if (fixes) void navigate({ to: "/hub/$page", params: { page: "chats" } });
          else if (lastChat)
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(lastChat.environmentId, lastChat.id)),
            });
          else {
            setView("repos");
            setOpenMobile(true);
          }
        }),
      )}
    </nav>
  );
}
