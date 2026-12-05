import { useSyncExternalStore } from "react";

import { isElectron } from "../../env";
import { useReleaseFlag, WORK_ITEMS_FLAG } from "../../fleet/releaseFlags";

/**
 * Fleet fork: a Review tab is a browser tab showing one chat with no sidebar and its pages,
 * PRs and links on the left. Each chat gets its own tab, named for it, so opening it again
 * focuses that tab. The tab's name marks the mode, so it survives reloads; `?review` in the
 * URL also turns it on.
 */
const REVIEW_WINDOW_NAME = "t3-review";

let reviewWindow: boolean | null = null;

export function isReviewWindow(): boolean {
  if (reviewWindow !== null) return reviewWindow;
  if (typeof window === "undefined") return false;
  if (
    new URLSearchParams(window.location.search).has("review") &&
    !window.name.startsWith(REVIEW_WINDOW_NAME)
  ) {
    window.name = REVIEW_WINDOW_NAME;
  }
  reviewWindow = window.name.startsWith(REVIEW_WINDOW_NAME);
  return reviewWindow;
}

/** The desktop app opens new windows in the system browser, so only the web client offers it. */
export function supportsReviewWindow(): boolean {
  return !isElectron && typeof window !== "undefined" && typeof window.open === "function";
}

/** Opens the chat at `href` in its own Review tab, or brings that tab forward. */
export function openReviewWindow(href: string): boolean {
  const url = new URL(href, window.location.href);
  url.searchParams.set("review", "");
  const opened = window.open(url.toString(), `${REVIEW_WINDOW_NAME}:${url.pathname}${url.hash}`);
  opened?.focus();
  return opened !== null;
}

/** Turns this window back into a normal T3 window. */
export function leaveReviewWindow(): void {
  window.name = "";
  const url = new URL(window.location.href);
  url.searchParams.delete("review");
  window.location.replace(url);
}

type AppMessageSender = (text: string) => Promise<void>;
const senders = new Map<string, AppMessageSender>();
const listeners = new Set<() => void>();

/**
 * ChatView owns sending a message as the user. It lends that here so the Review pane's pages
 * can send feedback into the chat they belong to. Returns the release function.
 */
export function lendAppMessageSender(threadKey: string, send: AppMessageSender): () => void {
  senders.set(threadKey, send);
  for (const listener of listeners) listener();
  return () => {
    if (senders.get(threadKey) !== send) return;
    senders.delete(threadKey);
    for (const listener of listeners) listener();
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAppMessageSender(threadKey: string | null): AppMessageSender | undefined {
  return useSyncExternalStore(subscribe, () =>
    threadKey === null ? undefined : senders.get(threadKey),
  );
}

/**
 * The left panel shows the chat ("chat") or the chat's Page ("page"); the Page also opens as a
 * right-panel surface. "items" keeps the chat (narrow, foldable) and puts its Work Items beside it.
 */
export type ReviewView = "chat" | "page" | "items";

const REVIEW_VIEW_KEY = "t3-fleet:review-view";

/** The item a link asked for (`?item=<n>`, from the home screen), or null. */
export function linkedItemNumber(): number | null {
  if (typeof window === "undefined") return null;
  const value = Number(new URL(window.location.href).searchParams.get("item"));
  return Number.isInteger(value) && value > 0 ? value : null;
}
const viewListeners = new Set<() => void>();
let reviewView: ReviewView = "chat";
try {
  const stored =
    typeof window !== "undefined" ? window.localStorage.getItem(REVIEW_VIEW_KEY) : null;
  // "side" (Page beside the chat) is retired; it falls back to the chat.
  // "page" is retired too (#5): Work Items replaced it.
  if (stored === "page" || stored === "items" || linkedItemNumber() !== null) reviewView = "items";
} catch {
  // Storage is blocked; the chat shows.
}

export function setReviewView(next: ReviewView): void {
  if (next === reviewView) return;
  reviewView = next;
  try {
    window.localStorage.setItem(REVIEW_VIEW_KEY, next);
  } catch {
    // Not remembered; it still applies now.
  }
  for (const listener of viewListeners) listener();
}

/** Ctrl/Alt+T: flip the left panel between the chat and its Work Items. */
export function toggleReviewItems(): void {
  setReviewView(reviewView === "chat" ? "items" : "chat");
}

/** Whether the Review tab shows the chat or the chat's Page. */
export function useReviewView(): ReviewView {
  const itemsOn = useReleaseFlag(WORK_ITEMS_FLAG);
  const view = useSyncExternalStore<ReviewView>(
    (listener) => {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    () => reviewView,
    () => "chat",
  );
  // Behind its release flag, the Items view falls back to the chat.
  // The old Page is retired (#5); anything still asking for it gets the Items.
  const shown = view === "page" ? "items" : view;
  return shown === "items" && !itemsOn ? "chat" : shown;
}

/** In the Work Items view, the chat can fold away to a thin rail. */
const foldListeners = new Set<() => void>();
// Items view starts with the chat folded away; the header keeps the chat's name and status.
let chatFolded = true;

export function setChatFolded(next: boolean): void {
  if (next === chatFolded) return;
  chatFolded = next;
  for (const listener of foldListeners) listener();
}

export function useChatFolded(): boolean {
  return useSyncExternalStore(
    (listener) => {
      foldListeners.add(listener);
      return () => foldListeners.delete(listener);
    },
    () => chatFolded,
    () => true,
  );
}
