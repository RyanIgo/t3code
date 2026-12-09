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
 * The left panel shows the chat alone ("chat"), or the chat (narrow, foldable) with its Work
 * Items beside it ("items", the default). The old Page is gone (#5, Work Items #1).
 */
export type ReviewView = "chat" | "items";

const REVIEW_VIEW_KEY = "t3-fleet:review-view";

/** The item a link asked for (`?item=<n>`, from the home screen), or null. */
export function linkedItemNumber(): number | null {
  if (typeof window === "undefined") return null;
  const value = Number(new URL(window.location.href).searchParams.get("item"));
  return Number.isInteger(value) && value > 0 ? value : null;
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
  return view === "items" && !itemsOn ? "chat" : view;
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
