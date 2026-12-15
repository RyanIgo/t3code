import { useSyncExternalStore } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";

import { useOnHub } from "../onHub";
import { useReleaseFlag } from "../releaseFlags";

/**
 * Fleet fork (#59): on a computer the left of every page is the fleet panel (the home's column
 * with T3's header and footer buttons), not T3's chat list. ☰ → All chats brings the list back
 * until Home is pressed.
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

const useHomeChatsShown = () =>
  useSyncExternalStore(
    subscribe,
    () => chatsShown,
    () => false,
  );

/** The phone keeps its own home and the chat list behind ☰ (the sidebar's mobile width). */
const PHONE_WIDTH = "(max-width: 767px)";

/** The phone's drawer shows the computer's side panel (Me, Pinned, Repos) instead of T3's list. */
const PHONE_PANEL_FLAG = "070e4ba4b311";

/** Whether this screen is a phone whose drawer is the side panel. */
export function usePhonePanel(): boolean {
  const phone = useMediaQuery(PHONE_WIDTH);
  const flag = useReleaseFlag(PHONE_PANEL_FLAG);
  const onHub = useOnHub();
  return phone && flag && onHub;
}

/** Which list the left sidebar draws on this screen. */
export const sidebarContent = (
  phone: boolean,
  chatsShown: boolean,
  phonePanel = false,
): "fleet" | "chats" => ((!phone || phonePanel) && !chatsShown ? "fleet" : "chats");

export function useSidebarContent(): "fleet" | "chats" {
  return sidebarContent(useMediaQuery(PHONE_WIDTH), useHomeChatsShown(), usePhonePanel());
}

/** The home's For you list, so Home can put it back at the top. */
export const FOR_YOU_LIST_ID = "desktop-home-for-you";

/** #33: Home lands on the plain home: T3's chat list folded away and For you at the top. */
export function resetHomeView(): void {
  showHomeChats(false);
  document.getElementById(FOR_YOU_LIST_ID)?.scrollTo({ top: 0 });
}
