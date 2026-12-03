import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  BellIcon,
  CalendarClockIcon,
  CircleDotIcon,
  EllipsisIcon,
  FolderGit2Icon,
  GaugeIcon,
  MessageSquareIcon,
  ServerIcon,
  SettingsIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { readIssueListPreferences } from "~/components/issue/issueListPreferences";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { readPullRequestListPreferences } from "~/components/pullRequest/pullRequestListPreferences";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { useSidebar } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";
import { useVisibleThreadShells } from "~/state/entities";
import { useIssuesSupported, usePullRequestsSupported } from "~/state/environments";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";

import { lastOpenedChat } from "../opening/lastOpenedChat";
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
 * Fleet fork: on a phone, a bottom bar with Now · Repos · Chat · More, so pages and chats are one
 * tap apart without the slide-in menu (which stays for the full chat list).
 */
export function PhoneTabBar() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const { view, setView, onHub } = useFleetSidebarView();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const threads = useVisibleThreadShells();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const pullRequests = usePullRequestsSupported();
  const issues = useIssuesSupported();
  const typing = useTyping();
  const shown = isMobile && onHub && !typing;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the page CSS to leave room for the bar while it shows
  useEffect(() => {
    if (!shown) return;
    document.documentElement.setAttribute(ROOM_ATTRIBUTE, "");
    return () => document.documentElement.removeAttribute(ROOM_ATTRIBUTE);
  }, [shown]);

  if (!shown) return null;
  const active = phoneTab(pathname, openMobile && view === "now");
  const go = (to: () => void) => () => {
    setOpenMobile(false);
    to();
  };
  const lastChat = lastOpenedChat(threads, visits);
  const tab = (id: string, label: string, icon: ReactNode, onClick: () => void) => (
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
      {icon}
      {label}
    </button>
  );
  const more: ReadonlyArray<{ label: string; icon: ReactNode; open: () => void }> = [
    ...(pullRequests
      ? [
          {
            label: "Pull requests",
            icon: <PullRequestGlyph.pullRequest />,
            open: () =>
              void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() }),
          },
        ]
      : []),
    ...(issues
      ? [
          {
            label: "Issues",
            icon: <CircleDotIcon />,
            open: () => void navigate({ to: "/issues", search: readIssueListPreferences() }),
          },
        ]
      : []),
    {
      label: "Machines",
      icon: <ServerIcon />,
      open: () => void navigate({ to: "/hub/$page", params: { page: "machines" } }),
    },
    {
      label: "Scheduled tasks",
      icon: <CalendarClockIcon />,
      open: () => void navigate({ to: "/hub/$page", params: { page: "scheduled" } }),
    },
    { label: "Usage", icon: <GaugeIcon />, open: () => void navigate({ to: "/usage" }) },
    { label: "Settings", icon: <SettingsIcon />, open: () => void navigate({ to: "/settings" }) },
  ];
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 flex h-(--fleet-tabbar-height) border-t bg-background pb-safe"
    >
      {tab("now", "Now", <BellIcon />, () => {
        setView("now");
        setOpenMobile(!(openMobile && view === "now"));
      })}
      {tab(
        "repos",
        "Repos",
        <FolderGit2Icon />,
        go(() => void navigate({ to: "/hub/$page", params: { page: "repos" } })),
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
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              aria-current={active === "more" ? "page" : undefined}
              className={cn(
                "flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 text-2xs font-medium [&_svg]:size-5",
                active === "more" ? "text-primary" : "text-muted-foreground",
              )}
            />
          }
        >
          <EllipsisIcon />
          More
        </MenuTrigger>
        <MenuPopup side="top" align="end">
          {more.map((item) => (
            <MenuItem key={item.label} density="touch" onClick={go(item.open)}>
              {item.icon}
              {item.label}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    </nav>
  );
}
