import type { MouseEvent } from "react";

import { legacyRepoHref } from "./repoAddress";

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

/**
 * A Work Item's address: its chat with the item open; a chat no machine has opens hub-only on the
 * hub's Work Items page (#61).
 */
export const itemHref = (threadId: string, environmentId: string | null, item?: number): string => {
  const chat = chatHref(threadId, environmentId);
  if (chat) return item === undefined ? chat : `${chat}?item=${item}`;
  return `/hub/items?thread=${encodeURIComponent(threadId)}${item === undefined ? "" : `&item=${item}`}`;
};

/**
 * A repo page's older hub address, with a ticket open when given. #95: links on screen use
 * useRepoLinks, which gives `/repos/<name>` while its flag is on.
 */
export const repoHref = legacyRepoHref;
