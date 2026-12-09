import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { linkedSurfaceFrom } from "../../components/review/reviewWindow";
import { openMarkup, setMarkupReviewThread } from "../markup/markupImage";
import { usePageLinks } from "./usePageLinks";
import { useReviewViewKeys } from "./useReviewViewKeys";

/** A review link opens its surface once per tab, not again when the chat re-renders. */
let openedLinks = false;
const LINK_SETTLE_MS = 2500;

/**
 * Fleet fork: what a Review tab sets up for its chat: the Alt+T view shortcut, links from hub
 * pages opening beside the chat, Mark up for images without a thread, and review links
 * (`?browse=`, `?markup=`). Draws nothing.
 */
export function ReviewWindowHooks(props: { readonly threadRef: ScopedThreadRef }) {
  const onHub = useHubSidebar() !== null;
  useReviewViewKeys(onHub);
  const openLink = usePageLinks(onHub, props.threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- image viewers without a thread open markups in this Review tab's chat
  useEffect(() => {
    if (!onHub) return;
    setMarkupReviewThread(props.threadRef);
    return () => setMarkupReviewThread(null);
  }, [onHub, props.threadRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a review link (?browse=, ?markup=) opens its surface once, when the tab loads
  useEffect(() => {
    if (!onHub || openedLinks) return;
    const { browse, markup } = linkedSurfaceFrom(window.location.href);
    if (!browse && !markup) return;
    // After the chat's own browser tabs come back, so the linked surface ends up in front.
    const timer = window.setTimeout(() => {
      openedLinks = true;
      if (browse) void openLink(browse);
      if (markup) openMarkup(props.threadRef, { src: markup, name: "Review screenshot" });
    }, LINK_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [onHub, openLink, props.threadRef]);
  return null;
}
