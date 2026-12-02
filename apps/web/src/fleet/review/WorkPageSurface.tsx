import type { ScopedThreadRef } from "@t3tools/contracts";

import { useReviewView } from "../../components/review/reviewWindow";
import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { usePageNotifier } from "./usePageNotifier";
import { WorkPageFrame } from "./WorkPageFrame";

/**
 * Fleet fork: in the Review tab, the chat's Page takes the chat's place when "Page" is picked.
 * The chat stays mounted underneath (hidden), so its draft and scroll survive the switch. This
 * stays mounted either way so a Page edit still reaches the chat's agent after you switch back.
 */
export function WorkPageSurface(props: { readonly threadRef: ScopedThreadRef }) {
  const view = useReviewView();
  const onHub = useHubSidebar() !== null;
  usePageNotifier(props.threadRef, onHub);
  if (view !== "page" || !onHub) return null;
  return (
    <div data-review-keep="" className="min-h-0 flex-1">
      <WorkPageFrame threadId={props.threadRef.threadId} />
    </div>
  );
}
