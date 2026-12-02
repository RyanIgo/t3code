import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import { isReviewWindow, useReviewView } from "../../components/review/reviewWindow";
import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { setMarkupReviewThread } from "../markup/markupImage";
import { closePageOnRight, showPageOnRight } from "./pageSurface";
import { usePageLinks } from "./usePageLinks";
import { usePageNotifier } from "./usePageNotifier";
import { useReviewViewKeys } from "./useReviewViewKeys";
import { WorkPageFrame } from "./WorkPageFrame";

/** Fleet fork: the surface menu's "Page" action, only in the hub's Review tab. */
export function usePageSurfaceOpener(threadRef: ScopedThreadRef | null): (() => void) | undefined {
  const onHub = useHubSidebar() !== null;
  if (!onHub || threadRef === null || !isReviewWindow()) return undefined;
  return () => showPageOnRight(threadRef);
}

/**
 * Fleet fork: in the Review tab, the chat's Page takes the chat's place when "Page" is picked.
 * The chat stays mounted underneath (hidden), so its draft and scroll survive the switch. This
 * stays mounted either way so a Page edit still reaches the chat's agent after you switch back,
 * and so the view shortcuts work wherever focus is.
 */
export function WorkPageSurface(props: { readonly threadRef: ScopedThreadRef }) {
  const view = useReviewView();
  const onHub = useHubSidebar() !== null;
  usePageNotifier(props.threadRef, onHub);
  useReviewViewKeys(onHub, props.threadRef);
  usePageLinks(onHub, props.threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- image viewers without a thread open markups in this Review tab's chat
  useEffect(() => {
    if (!onHub) return;
    setMarkupReviewThread(props.threadRef);
    return () => setMarkupReviewThread(null);
  }, [onHub, props.threadRef]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the header switch and Alt+T set the view without a thread; this keeps one Page on screen
  useEffect(() => {
    if (onHub && view === "page") closePageOnRight(props.threadRef);
  }, [onHub, view, props.threadRef]);
  if (view !== "page" || !onHub) return null;
  return (
    <div data-review-keep="" className="min-h-0 flex-1">
      <WorkPageFrame threadId={props.threadRef.threadId} />
    </div>
  );
}
