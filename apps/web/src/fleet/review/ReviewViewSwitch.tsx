import { cn } from "~/lib/utils";

import {
  setReviewView,
  type ReviewView,
  useReviewView,
} from "../../components/review/reviewWindow";
import { useOnHub } from "../onHub";

// One word list: Work Items.
const VIEWS: ReadonlyArray<{ readonly value: ReviewView; readonly label: string }> = [
  { value: "chat", label: "Chat" },
  { value: "items", label: "Work Items" },
];

/**
 * Fleet fork: Chat | Items switch for the left panel, in the Review tab's chat header (#5: Work
 * Items replaced the old Page).
 */
export function ReviewViewSwitch(props: {
  /** The one Work Items page: the view it shows, and how it flips. */
  readonly view?: ReviewView;
  readonly onView?: (view: ReviewView) => void;
}) {
  const stored = useReviewView();
  const onHub = useOnHub();
  if (!onHub) return null;
  return <ViewTabs view={props.view ?? stored} onView={props.onView ?? setReviewView} />;
}

function ViewTabs(props: {
  readonly view: ReviewView;
  readonly onView: (view: ReviewView) => void;
}) {
  const { view } = props;
  return (
    <div
      role="tablist"
      aria-label="Chat or Work Items (Alt+T)"
      className="flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5 [-webkit-app-region:no-drag]"
    >
      {VIEWS.map(({ value, label }) => {
        return (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={view === value}
            aria-label={`${label} (Alt+T)`}
            onClick={() => props.onView(value)}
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
