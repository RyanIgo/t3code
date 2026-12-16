import type { MouseEvent } from "react";

/** Opens a link in this chat's browser on the right (handled by usePageLinks). */
export function openInBrowser(url: string): void {
  window.postMessage({ type: "t3-fleet:open-link", url }, window.location.origin);
}

/**
 * Tells this chat's browser which card is on screen (usePageLinks): `open` shows its screen there;
 * otherwise a card's screen already there moves to this card's, or closes when it has none.
 */
export function cardInBrowser(
  chat: string,
  card: string | null,
  url: string | null,
  open: boolean,
): void {
  window.postMessage(
    { type: "t3-fleet:card-screen", chat, card, url, open },
    window.location.origin,
  );
}

/**
 * A plain click on a web link inside an item opens it in the browser beside the item, not a new
 * tab; Ctrl/Cmd/middle-click still opens a tab. Used on the card, so markdown notes are covered.
 */
export function openLinksBeside(event: MouseEvent<HTMLElement>, open: (url: string) => void): void {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const anchor = (event.target as HTMLElement).closest("a[href]");
  const href = anchor?.getAttribute("href") ?? "";
  if (!/^https?:\/\//i.test(href)) return;
  event.preventDefault();
  open(href);
}
