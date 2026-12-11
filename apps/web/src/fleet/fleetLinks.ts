import type { MouseEvent } from "react";

import { repoAddressOf } from "./repoAddress";

/**
 * Fleet fork (#34): controls that open a page are real links, so right-click → Open in new tab
 * (and Ctrl/Cmd-click) work; a plain click still opens it in place.
 */
export const linkClick = (open: () => void) => (event: MouseEvent) => {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  open();
};

/** A chat's address in T3, when its machine is known. */
export const chatHref = (threadId: string, environmentId: string | null): string | undefined =>
  environmentId
    ? `/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`
    : undefined;

/** The one chat page's release flag: the Review layout is the chat; `?review` only forwards. */
export const ONE_CHAT_FLAG = "2729ed572064";

/**
 * A Work Item's address: its chat with the item open, or the hub's Work Items page when no machine
 * has the chat. With `review`, its Items open (`?review&item=N`, `?review&items`; item 0 is Agent
 * asks); with `oneChat` the same link without `?review`.
 */
export const itemHref = (
  threadId: string,
  environmentId: string | null,
  item?: number,
  review = false,
  oneChat = false,
): string => {
  const chat = chatHref(threadId, environmentId);
  if (chat && review) {
    const open = item === undefined ? "items" : `item=${item}`;
    return oneChat ? `${chat}?${open}` : `${chat}?review&${open}`;
  }
  if (chat) return item === undefined ? chat : `${chat}?item=${item}`;
  return `/hub/items?thread=${encodeURIComponent(threadId)}${item === undefined ? "" : `&item=${item}`}`;
};

/** Whether an address's search string asks for Review. */
export const hasReviewParam = (search: string): boolean =>
  new URLSearchParams(search).has("review");

/** `href` (an in-app path) with Review on or off; everything else on it is kept. */
export function withReview(href: string, on: boolean): string {
  const url = new URL(href, "http://x");
  url.searchParams.delete("review");
  // A bare flag (`items`) stays bare, not `items=`.
  const rest = url.searchParams.toString().replace(/=(?=&|$)/g, "");
  // Review leads, so every link to the same item is the same address.
  const search = on ? (rest ? `review&${rest}` : "review") : rest;
  return `${url.pathname}${search ? `?${search}` : ""}${url.hash}`;
}

/**
 * An in-app link as the one address. A chat link to an item (`?item=N`) becomes its Review
 * Items address; everything else is unchanged. With `oneChat` the chat is that page: a
 * link loses any `?review` (an old address forwards) and keeps the rest.
 */
export function itemAddress(href: string, oneChat = false): string {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const url = new URL(href, "http://x");
  if (url.pathname.startsWith("/hub/") || url.pathname.startsWith("/repos/")) return href;
  if (oneChat) return url.searchParams.has("review") ? withReview(href, false) : href;
  return url.searchParams.has("item") ? withReview(href, true) : href;
}

/**
 * A chat's Review item address as the phone's Work Items screen, which fits a phone; null for any
 * other address. `?review&items` opens the chat's list there. With `oneChat` a chat's
 * item address needs no `?review`.
 */
export function phoneItemAddress(href: string, oneChat = false): string | null {
  if (!href.startsWith("/") || href.startsWith("//")) return null;
  const url = new URL(href, "http://x");
  if (!oneChat && !url.searchParams.has("review")) return null;
  if (!url.searchParams.has("item") && !url.searchParams.has("items")) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || ["hub", "repos", "a", "fleet"].includes(parts[0]!)) return null;
  const [env, thread] = parts.map((part) => decodeURIComponent(part)) as [string, string];
  const raw = url.searchParams.get("item");
  const item = raw !== null && /^\d+$/.test(raw) ? `&item=${raw}` : "";
  return `/hub/items?thread=${encodeURIComponent(thread)}&env=${encodeURIComponent(env)}${item}`;
}

/** On a phone, the item address as the phone's screen; otherwise unchanged. */
export const itemAddressFor = (href: string, phone: boolean, oneChat = false): string =>
  phone
    ? (phoneItemAddress(itemAddress(href, oneChat), oneChat) ?? itemAddress(href, oneChat))
    : itemAddress(href, oneChat);

/** The first part of an in-app path that is a page of its own, not a chat's machine. */
const NOT_A_MACHINE = new Set([
  "a",
  "approve-agent",
  "connect",
  "connect-agent",
  "draft",
  "fleet",
  "guest",
  "hub",
  "issues",
  "linked",
  "new",
  "pair",
  "projects",
  "pull-requests",
  "repos",
  "settings",
  "threads",
  "usage",
  "workflows",
]);

/** Whether a path is a chat's own address (`/<machine>/<chat>`), the one chat page. */
export function isChatPath(pathname: string): boolean {
  const parts = pathname.split("/").filter(Boolean);
  return parts.length === 2 && !NOT_A_MACHINE.has(parts[0]!);
}

/** Whether a link leaves T3 (another site), the only kind that opens a new tab. */
export function isOutsideLink(href: string, origin: string): boolean {
  try {
    return new URL(href, origin).origin !== origin;
  } catch {
    return false;
  }
}

/**
 * A repo page's address by its title, with a ticket open when given (#95). Links on screen use
 * useRepoLinks, which knows each page's GitHub name; the repo page swaps a title's address for its own.
 */
export const repoHref = (app: string, ticket?: string | null): string =>
  repoAddressOf([], app, ticket);

/**
 * A link in a hub page's frame that leaves the frame (`target=_top` or `_blank`) to one
 * of T3's own pages, as the in-app path to open in place; null for another site, the hub's own
 * framed pages (/fleet/…) and links that stay in the frame.
 */
export function frameLinkInPlace(
  anchor: { readonly href: string; readonly target: string },
  origin: string,
  options: {
    /** A document's links: every link to T3's own pages, whatever its target. */
    readonly anyTarget?: boolean;
    /** The framed page's own address, for its relative links. */
    readonly base?: string;
    /** the chat is one page, so links drop `?review`. */
    readonly oneChat?: boolean;
  } = {},
): string | null {
  const leaves =
    anchor.target === "_top" || anchor.target === "_blank" || anchor.target === "_parent";
  if (!leaves && !options.anyTarget) return null;
  if (anchor.href === "" || anchor.href.startsWith("#")) return null;
  let url: URL;
  try {
    url = new URL(anchor.href, options.base ?? origin);
  } catch {
    return null;
  }
  if (url.origin !== origin || url.pathname.startsWith("/fleet/")) return null;
  if (options.anyTarget && !isAppPagePath(url.pathname)) return null;
  return itemAddress(`${url.pathname}${url.search}${url.hash}`, options.oneChat);
}

/** One of T3's own pages: Home and hub screens, a repo, a document, or a chat; not a file. */
function isAppPagePath(pathname: string): boolean {
  if (/\.[a-z0-9]{1,5}$/i.test(pathname)) return false;
  return /^\/(?:$|repos\/.+|hub\/[^/]+$|a\/[0-9a-f]{6,40}$|[^/]+\/[^/]+$)/i.test(pathname);
}

const inPlaceDocs = new WeakSet<Document>();
/** Plain clicks on such links in a hub frame open in place through `open`. */
export function installFrameLinksInPlace(
  doc: Document | null | undefined,
  open: (path: string) => void,
  anyTarget = false,
  oneChat = false,
): void {
  if (!doc || inPlaceDocs.has(doc)) return;
  inPlaceDocs.add(doc);
  doc.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element | null)?.closest?.(
      "a[href]",
    ) as HTMLAnchorElement | null;
    if (!anchor || anchor.hasAttribute("download")) return;
    const path = frameLinkInPlace(
      { href: anchor.getAttribute("href") ?? "", target: anchor.target },
      window.location.origin,
      { anyTarget, base: doc.URL, oneChat },
    );
    if (path === null) return;
    event.preventDefault();
    open(path);
  });
}
