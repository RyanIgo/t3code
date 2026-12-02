import type { ScopedThreadRef } from "@t3tools/contracts";

import { useReviewView } from "../../components/review/reviewWindow";
import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { usePageNotifier } from "./usePageNotifier";
import { useReviewViewKeys } from "./useReviewViewKeys";
import { WorkPageFrame } from "./WorkPageFrame";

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
  useReviewViewKeys(onHub);
  if (view !== "page" || !onHub) return null;
  return (
    <div data-review-keep="" className="min-h-0 flex-1">
      <WorkPageFrame threadId={props.threadRef.threadId} />
    </div>
  );
}

/** Fleet fork: the Page beside the chat ("Side"), a column on the right of the chat. */
export function WorkPageSidePanel(props: { readonly threadRef: ScopedThreadRef }) {
  const view = useReviewView();
  const onHub = useHubSidebar() !== null;
  if (view !== "side" || !onHub) return null;
  return (
    <aside
      aria-label="Page"
      className="min-h-0 w-[44%] min-w-80 max-w-[60rem] shrink-0 border-l border-border"
    >
      <WorkPageFrame threadId={props.threadRef.threadId} />
    </aside>
  );
}
