import { useRouter, useLocation } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import {
  hasReviewParam,
  isChatPath,
  itemHref,
  ONE_CHAT_FLAG,
  phoneItemAddress,
  withReview,
} from "../../fleet/fleetLinks";
import { useReleaseFlag } from "../../fleet/releaseFlags";

/** A chat has one page, today's Review layout, and `?review` only forwards to it. */
export const useOneChatPage = (): boolean => useReleaseFlag(ONE_CHAT_FLAG);

/** The sidebar's own phone width; the phone keeps its own screens. */
const usePhoneWidth = (): boolean => useMediaQuery("(max-width: 767px)");

/**
 * One address (rules R1-R4, R10): Review is set by the address (`?review`) alone, opens in place, and
 * Back or leaving the chat leaves it.
 */

/** Where the Review button goes from a chat's path: the same chat, with `?review`. */
export const reviewOpenAddress = (path: string): string => withReview(path, true);

/** Where Leave Review goes: this address without `?review` (the item and the rest kept). */
export const reviewLeaveAddress = (location: {
  readonly pathname: string;
  readonly searchStr: string;
  readonly hash: string;
}): string =>
  withReview(
    `${location.pathname}${location.searchStr}${location.hash ? `#${location.hash}` : ""}`,
    false,
  );

let unavailableChats = 0;
const unavailableListeners = new Set<() => void>();
const emitUnavailable = () => {
  for (const listener of unavailableListeners) listener();
};

/**
 * The chat on screen can't open (its machine isn't connected). Review then keeps the sidebar, so
 * the page is never a dead end. Returns the release function.
 */
export function markReviewChatUnavailable(): () => void {
  unavailableChats += 1;
  emitUnavailable();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    unavailableChats -= 1;
    emitUnavailable();
  };
}

export const reviewChatUnavailable = (): boolean => unavailableChats > 0;

/** Whether Review hides the sidebar here: on, and its chat can open. */
export function useReviewHidesSidebar(): boolean {
  const isReview = useIsReview();
  // The one chat page keeps the sidebar, like chats did.
  const oneChat = useOneChatPage();
  const unavailable = useSyncExternalStore(
    (listener) => {
      unavailableListeners.add(listener);
      return () => unavailableListeners.delete(listener);
    },
    reviewChatUnavailable,
    () => false,
  );
  return isReview && !unavailable && !oneChat;
}

/**
 * Where "Open in Work Items" goes for a chat that can't open: the hub's Work Items page for it,
 * with the linked item, since the hub still has the chat's items.
 */
export function unavailableChatItemsHref(threadId: string, searchStr: string): string {
  const raw = new URLSearchParams(searchStr).get("item");
  const item = raw !== null && /^\d+$/.test(raw) ? Number(raw) : undefined;
  return itemHref(threadId, null, item);
}

/**
 * Whether a Review route shows the way-out screen: its chat can't show (deleted or missing on a
 * connected machine) and nothing else is on screen or on its way. A chat still loading waits.
 */
export function reviewRecoveryShown(input: {
  readonly review: boolean;
  readonly background: boolean;
  readonly hasView: boolean;
  readonly hasRedirect: boolean;
  readonly renderState: "loading" | "ready" | "missing" | "unreachable";
}): boolean {
  if (!input.review || input.background || input.hasView || input.hasRedirect) return false;
  return input.renderState === "missing";
}

/**
 * A Review item address opened on a phone (a pasted link, an old bookmark) swaps itself for the
 * phone's Work Items screen, which fits; the desktop panel does not.
 */
export function usePhoneItemsInstead(): void {
  const phone = usePhoneWidth();
  const oneChat = useOneChatPage();
  const router = useRouter();
  const href = useLocation({
    select: (location) =>
      `${location.pathname}${location.searchStr}${location.hash ? `#${location.hash}` : ""}`,
  });
  const target = oneChatAddress(href, { phone, oneChat });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- swaps a Review item address for the phone's screen once per address
  useEffect(() => {
    if (target) router.history.replace(target);
  }, [router, target]);
}

/**
 * Where an address opened on a chat goes instead, or null to stay. A phone swaps a chat's item
 * address for its Work Items screen. With the one chat page an old `?review` address
 * forwards to the same chat without it (R10), the item and the rest kept.
 */
export function oneChatAddress(
  href: string,
  options: { readonly phone: boolean; readonly oneChat: boolean },
): string | null {
  const phoneScreen = options.phone ? phoneItemAddress(href, options.oneChat) : null;
  if (phoneScreen !== null) return phoneScreen;
  if (!options.oneChat) return null;
  const url = new URL(href, "http://x");
  if (!isChatPath(url.pathname) || !url.searchParams.has("review")) return null;
  return withReview(href, false);
}

/**
 * Whether this page shows Review: by the address (`?review`). With the one chat page,
 * every chat's own address on a computer; the phone keeps its own chat screen.
 */
export function useIsReview(): boolean {
  const oneChat = useOneChatPage();
  const phone = usePhoneWidth();
  const chatPath = useLocation({ select: (location) => isChatPath(location.pathname) });
  const searchStr = useLocation({ select: (location) => location.searchStr });
  if (oneChat) return !phone && chatPath;
  return hasReviewParam(searchStr);
}

/**
 * Open and leave Review. Both stay in this tab's history (no reload): open pushes the chat's
 * Review address, so Back returns to where Rigo was with its sidebar; leave replaces it with the
 * plain chat.
 */
export function useReviewNavigation() {
  const router = useRouter();
  return {
    open: (path: string) => {
      router.history.push(reviewOpenAddress(path));
    },
    leave: () => {
      router.history.replace(reviewLeaveAddress(router.state.location));
    },
  };
}

/**
 * A link to an item (`?item=`) shows the Items when Review opens on it in place. Returns the
 * link's item as a key, so a new link to another item of the same chat opens it too.
 */
export function useLinkedItemOpensItems(isReview: boolean): string | undefined {
  const searchStr = useLocation({ select: (location) => location.searchStr });
  const params = new URLSearchParams(searchStr);
  const linked = isReview && (params.has("item") || params.has("items"));
  const itemKey = linked ? (params.get("item") ?? "items") : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the address picks the view once per link; the switch still flips it after
  useEffect(() => {
    if (itemKey !== undefined) setReviewView("items");
  }, [itemKey]);
  return itemKey;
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
 * The left panel shows the chat alone ("chat"), or the chat (narrow, foldable) with its Work
 * Items beside it ("items", the default). The old Page is gone (#5, Work Items #1).
 */
export type ReviewView = "chat" | "items";

const REVIEW_VIEW_KEY = "t3-fleet:review-view";

/** The item a link asked for (`?item=<n>`, from the home screen), or null. */
export function linkedItemNumber(): number | null {
  if (typeof window === "undefined") return null;
  const raw = new URL(window.location.href).searchParams.get("item");
  if (raw === null || raw.trim() === "") return null;
  const value = Number(raw);
  // #90: item 0 is the chat's pinned Agent asks entry.
  return Number.isInteger(value) && value >= 0 ? value : null;
}
/**
 * Review links (UI review items): `?panel=deploys` opens the Work Items on Deploys,
 * `?panel=create` on the Create panel; null for anything else.
 */
export type LinkedPanel = "deploys" | "create";
export function linkedPanelFrom(href: string): LinkedPanel | null {
  const value = new URL(href).searchParams.get("panel");
  return value === "deploys" || value === "create" ? value : null;
}
export function linkedPanel(): LinkedPanel | null {
  return typeof window === "undefined" ? null : linkedPanelFrom(window.location.href);
}

/**
 * Review links: `?browse=<url>` opens that web page in the chat's browser, `?markup=<path>` a
 * picture from this site in Mark up. Mark up only takes this site's own pictures.
 */
export function linkedSurfaceFrom(href: string): {
  readonly browse: string | null;
  readonly markup: string | null;
} {
  const url = new URL(href);
  const web = (value: string | null) => {
    if (!value) return null;
    try {
      const parsed = new URL(value, url.origin);
      return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
    } catch {
      return null;
    }
  };
  const picture = web(url.searchParams.get("markup"));
  return {
    browse: web(url.searchParams.get("browse")),
    markup: picture !== null && new URL(picture).origin === url.origin ? picture : null,
  };
}

const viewListeners = new Set<() => void>();
/**
 * The view a Review tab opens on: the Items, unless the chat alone was picked last. A link to an
 * item always opens the Items; older stored views ("page", "side") were retired and do too.
 */
export function initialReviewView(stored: string | null, linkedItem: number | null): ReviewView {
  return stored === "chat" && linkedItem === null ? "chat" : "items";
}
let reviewView: ReviewView = "items";
try {
  const stored =
    typeof window !== "undefined" ? window.localStorage.getItem(REVIEW_VIEW_KEY) : null;
  reviewView = initialReviewView(stored, linkedItemNumber() ?? (linkedPanel() ? 0 : null));
} catch {
  // Storage is blocked; the Items show.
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

/** Whether the Review tab shows the chat alone or with its Work Items. */
export function useReviewView(): ReviewView {
  return useSyncExternalStore<ReviewView>(
    (listener) => {
      viewListeners.add(listener);
      return () => viewListeners.delete(listener);
    },
    () => reviewView,
    () => "chat",
  );
}
