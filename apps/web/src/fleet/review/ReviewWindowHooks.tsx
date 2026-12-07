import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { setMarkupReviewThread } from "../markup/markupImage";
import { usePageLinks } from "./usePageLinks";
import { useReviewViewKeys } from "./useReviewViewKeys";

/**
 * Fleet fork: what a Review tab sets up for its chat: the Alt+T view shortcut, links from hub
 * pages opening beside the chat, and Mark up for images without a thread. Draws nothing.
 */
export function ReviewWindowHooks(props: { readonly threadRef: ScopedThreadRef }) {
  const onHub = useHubSidebar() !== null;
  useReviewViewKeys(onHub);
  usePageLinks(onHub, props.threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- image viewers without a thread open markups in this Review tab's chat
  useEffect(() => {
    if (!onHub) return;
    setMarkupReviewThread(props.threadRef);
    return () => setMarkupReviewThread(null);
  }, [onHub, props.threadRef]);
  return null;
}
