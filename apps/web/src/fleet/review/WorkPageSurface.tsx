import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { useReviewView } from "../../components/review/reviewWindow";
import { WorkPageFrame } from "./WorkPageFrame";

/**
 * Fleet fork: in the Review tab, the chat's Page takes the chat's place when "Page" is picked.
 * The chat stays mounted underneath (hidden), so its draft and scroll survive the switch.
 */
export function WorkPageSurface(props: { readonly threadId: string }) {
  const view = useReviewView();
  const onHub = useHubSidebar() !== null;
  if (view !== "page" || !onHub) return null;
  return (
    <div data-review-keep="" className="min-h-0 flex-1">
      <WorkPageFrame threadId={props.threadId} />
    </div>
  );
}
