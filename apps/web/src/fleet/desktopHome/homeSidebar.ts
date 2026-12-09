import { useLocation } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";

/**
 * Fleet fork (#11 pass 3): the desktop home owns the left of the window (For you is its
 * navigator), so T3's chat list is hidden there. "Chats" on the home brings it back for this
 * visit; leaving the home and coming back hides it again.
 */
let chatsShown = false;
const listeners = new Set<() => void>();

export function showHomeChats(shown: boolean): void {
  if (chatsShown === shown) return;
  chatsShown = shown;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useHomeChatsShown = () =>
  useSyncExternalStore(
    subscribe,
    () => chatsShown,
    () => false,
  );

/** The phone keeps its own home and the chat list behind ☰ (the sidebar's mobile width). */
const PHONE_WIDTH = "(max-width: 767px)";

/**
 * The desktop home, not its classic view or a hub page under it; and (#15) a desktop repo page,
 * which has the whole window too.
 */
const isDesktopHomeLocation = (pathname: string, search: Record<string, unknown>) =>
  search.view !== "classic" &&
  // #53: every hub screen (/hub/…) and hub page (/a/…) has the window without T3's chat list;
  // their bar has Home and a button to bring the list back.
  // The phone's own screens (Now, Answer, a chat's Work Items) have no top bar with Home, so on a
  // computer they keep the chat list as their way out.
  ((pathname.startsWith("/hub/") && !PHONE_SCREENS.has(pathname)) || pathname.startsWith("/a/"));

const PHONE_SCREENS = new Set(["/hub/now", "/hub/answer", "/hub/items"]);

/** Whether the app shell hides T3's chat list: on the desktop home, unless Chats was pressed. */
export function useHomeHidesSidebar(): boolean {
  const onHome = useLocation({
    select: (location) =>
      isDesktopHomeLocation(location.pathname, location.search as Record<string, unknown>),
  });
  const phone = useMediaQuery(PHONE_WIDTH);
  const shown = useHomeChatsShown();
  if (!onHome && chatsShown) showHomeChats(false);
  return onHome && !phone && !shown;
}

/** The home's For you list, so Home can put it back at the top. */
export const FOR_YOU_LIST_ID = "desktop-home-for-you";

/** #33: Home lands on the plain home: T3's chat list folded away and For you at the top. */
export function resetHomeView(): void {
  showHomeChats(false);
  document.getElementById(FOR_YOU_LIST_ID)?.scrollTo({ top: 0 });
}
