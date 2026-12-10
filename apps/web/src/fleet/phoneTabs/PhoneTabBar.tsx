import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  BellIcon,
  CircleHelpIcon,
  FolderGit2Icon,
  HouseIcon,
  MessageSquareIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { useSidebar } from "~/components/ui/sidebar";
import { useSoftwareKeyboardOpen } from "~/hooks/useSoftwareKeyboardOpen";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";

import { ONE_HOME_FLAG } from "../homeForwards";
import { useNeedsYouCount } from "../needs/needsCount";
import { lastOpenedChat } from "../opening/lastOpenedChat";
import { useOpenReposPanel } from "../phoneHome/PhoneHome";
import { urgentCount, usePhoneNow } from "../phoneNow/phoneNowData";
import { useReleaseFlag } from "../releaseFlags";
import { useFleetSidebarView } from "../sidebar/FleetSidebar";
import { phoneTab } from "./phoneTabs";

/** Set on <html> while the bar shows, so full-height screens leave room for it (index.css). */
const ROOM_ATTRIBUTE = "data-fleet-tabbar";

/** Typing hides the bar: on a phone the keyboard already takes the space. */
function useTyping(): boolean {
  const [typing, setTyping] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows focus in text fields to hide the bar while the phone keyboard is up
  useEffect(() => {
    const isField = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || target.matches("input, textarea, select"));
    const onIn = (event: FocusEvent) => setTyping(isField(event.target));
    const onOut = () => setTyping(false);
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
    };
  }, []);
  return typing;
}

/**
 * Fleet fork: on a phone, a bottom bar with Now · Answer · Repos · Chat, so pages and chats are one
 * tap apart without the slide-in menu (which stays for the full chat list). Now and Answer are the
 * phone's own pages (#2); Machines, pull requests and settings open from Now's menu.
 */
export function PhoneTabBar() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const { view, setView, onHub } = useFleetSidebarView();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const threads = useVisibleThreadShells();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const phone = usePhoneNow();
  const oneHome = useReleaseFlag(ONE_HOME_FLAG);
  const openRepos = useOpenReposPanel();
  // #95: the Now badge is the one Needs you number, the same on every screen.
  const needsYou = useNeedsYouCount();
  const badge = needsYou ? needsYou.total : urgentCount(phone);
  const typing = useTyping();
  // Focus inside a hub page's frame never reaches this document; the keyboard itself does (#5).
  const keyboardOpen = useSoftwareKeyboardOpen();
  const shown = isMobile && onHub && !typing && !keyboardOpen;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the page CSS to leave room for the bar while it shows
  useEffect(() => {
    if (!shown) return;
    document.documentElement.setAttribute(ROOM_ATTRIBUTE, "");
    return () => document.documentElement.removeAttribute(ROOM_ATTRIBUTE);
  }, [shown]);

  if (!shown) return null;
  const active = phoneTab(
    pathname,
    openMobile && view === "now",
    oneHome ? { reposListOpen: openMobile && view === "repos" } : null,
  );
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
      {oneHome
        ? // #95: Home, the computer's list.
          tab(
            "now",
            "Home",
            <HouseIcon />,
            go(() => void navigate({ to: "/hub/$page", params: { page: "overview" } })),
            { count: badge, className: "bg-destructive" },
          )
        : tab(
            "now",
            "Now",
            <BellIcon />,
            go(() => void navigate({ to: "/hub/$page", params: { page: "now" } })),
            { count: badge, className: "bg-destructive" },
          )}
      {tab(
        "answer",
        "Answer",
        <CircleHelpIcon />,
        go(() => void navigate({ to: "/hub/$page", params: { page: "answer" } })),
        { count: phone.asks.length, className: "bg-[var(--chart-4)]" },
      )}
      {tab(
        "repos",
        "Repos",
        <FolderGit2Icon />,
        oneHome
          ? // #95: the Repos board retired; the left panel's repo list covers it.
            openRepos
          : go(() => void navigate({ to: "/hub/$page", params: { page: "repos" } })),
      )}
      {tab(
        "chat",
        "Chat",
        <MessageSquareIcon />,
        go(() => {
          if (lastChat)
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
