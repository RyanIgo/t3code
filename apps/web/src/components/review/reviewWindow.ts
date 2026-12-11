import { useRouter, useLocation } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

import { isElectron } from "../../env";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { hasReviewParam, itemHref, phoneItemAddress, withReview } from "../../fleet/fleetLinks";
import { useReleaseFlag } from "../../fleet/releaseFlags";

/**
 * One address (rules R1-R4, R10): Review is set by the address (`?review`) alone, opens in place, and
 * Back or leaving the chat leaves it. Off, Review keeps the tab's name as before.
 */
export const ONE_ADDRESS_FLAG = "3e1f46bd6bae";
/** @public Whether the one-address rules are on here. */
export const useOneAddress = (): boolean => useReleaseFlag(ONE_ADDRESS_FLAG);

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
  const unavailable = useSyncExternalStore(
    (listener) => {
      unavailableListeners.add(listener);
      return () => unavailableListeners.delete(listener);
    },
    reviewChatUnavailable,
    () => false,
  );
  return isReview && !unavailable;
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
  // The sidebar's own phone width.
  const phone = useMediaQuery("(max-width: 767px)");
  const router = useRouter();
  const byAddress = useOneAddress();
  const href = useLocation({ select: (location) => `${location.pathname}${location.searchStr}` });
  const target = byAddress && phone ? phoneItemAddress(href) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- swaps a Review item address for the phone's screen once per address
  useEffect(() => {
    if (target) router.history.replace(target);
  }, [router, target]);
}

/** Whether this page shows Review: by the address with the one-address flag on, else by the tab's name. */
export function useIsReview(): boolean {
  const byAddress = useOneAddress();
  const searchStr = useLocation({ select: (location) => location.searchStr });
  return byAddress ? hasReviewParam(searchStr) : isReviewWindow();
}

/**
 * Open and leave Review. With the flag on both stay in this tab's history (no reload):
 * open pushes the chat's Review address, so Back returns to where Rigo was with its sidebar;
 * leave replaces it with the plain chat. Off, they are today's openReviewWindow and leaveReviewWindow.
 */
export function useReviewNavigation() {
  const router = useRouter();
  const byAddress = useOneAddress();
  return {
    /** Review is offered here: everywhere with the one-address flag on, else on the web only. */
    supported: byAddress || supportsReviewWindow(),
    open: (path: string) => {
      if (byAddress) router.history.push(reviewOpenAddress(path));
      else openReviewWindow(router.history.createHref(path));
    },
    leave: () => {
      if (!byAddress) return leaveReviewWindow();
      router.history.replace(reviewLeaveAddress(router.state.location));
    },
  };
}

/**
 * A link to an item (`?item=`) shows the Items when Review opens on it in place. Returns the
 * link's item as a key, so a new link to another item of the same chat opens it too.
 */
export function useLinkedItemOpensItems(isReview: boolean): string | undefined {
  const byAddress = useOneAddress();
  const searchStr = useLocation({ select: (location) => location.searchStr });
  const params = new URLSearchParams(searchStr);
  const linked = byAddress && isReview && (params.has("item") || params.has("items"));
  const itemKey = linked ? (params.get("item") ?? "items") : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the address picks the view once per link; the switch still flips it after
  useEffect(() => {
    if (itemKey !== undefined) setReviewView("items");
  }, [itemKey]);
  return itemKey;
}

/**
 * Fleet fork: Review mode shows one chat with no sidebar and its pages, PRs and links on the
 * left, in the same tab. The tab's name marks the mode, so it survives reloads; `?review` in
 * the URL also turns it on.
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

/** The Review address for `href`: the same page with `?review` set. */
export function reviewUrl(href: string, base: string): string {
  const url = new URL(href, base);
  url.searchParams.set("review", "");
  return url.toString();
}

/**
 * Opens the chat at `href` in Review mode in this tab (Rigo, 2026-12-09: no new page). Back
 * returns to where he was.
 */
export function openReviewWindow(href: string): void {
  const url = reviewUrl(href, window.location.href);
  window.name = `${REVIEW_WINDOW_NAME}:${new URL(url).pathname}`;
  window.location.assign(url);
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
