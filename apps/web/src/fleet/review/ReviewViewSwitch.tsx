import { cn } from "~/lib/utils";

import {
  setReviewView,
  type ReviewView,
  useReviewView,
} from "../../components/review/reviewWindow";
import { useFlagMark, useReleaseFlag, WORK_ITEMS_FLAG } from "../releaseFlags";
import { useHubSidebar } from "../sidebar/fleetSidebarData";

const VIEWS: ReadonlyArray<{ readonly value: ReviewView; readonly label: string }> = [
  { value: "chat", label: "Chat" },
  { value: "items", label: "Items" },
];

/**
 * Fleet fork: Chat | Items switch for the left panel, in the Review tab's chat header (#5: Work
 * Items replaced the old Page).
 */
export function ReviewViewSwitch() {
  const view = useReviewView();
  const onHub = useHubSidebar() !== null;
  const itemsOn = useReleaseFlag(WORK_ITEMS_FLAG);
  // Not yet released to everyone: a dashed outline says so (only those who see it get it).
  const itemsMark = useFlagMark(WORK_ITEMS_FLAG);
  if (!onHub || !itemsOn) return null;
  return (
    <div
      role="tablist"
      aria-label="Chat or Items (Alt+T)"
      className="flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5 [-webkit-app-region:no-drag]"
    >
      {VIEWS.filter(({ value }) => value !== "items" || itemsOn).map(({ value, label }) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={view === value}
          aria-label={`${label} (Alt+T)`}
          onClick={() => setReviewView(value)}
          className={cn(
            "cursor-pointer rounded px-2 py-0.5 text-xs font-medium",
            view === value
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
            value === "items" && itemsMark && "outline-1 outline-warning outline-dashed",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
