import { cn } from "~/lib/utils";

import {
  setReviewView,
  type ReviewView,
  useReviewView,
} from "../../components/review/reviewWindow";
import { useHubSidebar } from "../sidebar/fleetSidebarData";
import { useNavRules } from "../navRules";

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
  // One word list: Work Items.
  const navRules = useNavRules();
  if (!onHub) return null;
  return (
    <div
      role="tablist"
      aria-label={navRules ? "Chat or Work Items (Alt+T)" : "Chat or Items (Alt+T)"}
      className="flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5 [-webkit-app-region:no-drag]"
    >
      {VIEWS.map(({ value, label: oldLabel }) => {
        const label = navRules && value === "items" ? "Work Items" : oldLabel;
        return (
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
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
