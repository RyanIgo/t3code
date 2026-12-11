import { LogOutIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import {
  setReviewView,
  type ReviewView,
  useIsReview,
  useOneChatPage,
  useReviewNavigation,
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
export function ReviewViewSwitch() {
  const view = useReviewView();
  const onHub = useOnHub();
  // Only in Review: the desktop Home's Work Items pane shares this header.
  const isReview = useIsReview();
  // No Review mode to leave on the one chat page.
  const oneChat = useOneChatPage();
  const exitShown = isReview && !oneChat;
  if (!onHub) return null;
  return (
    <>
      <ViewTabs view={view} />
      {/* Leave Review sits beside the switch, so it shows in Chat and in Items. */}
      {exitShown ? <ExitReviewButton /> : null}
    </>
  );
}

/** Leaves Review for the same chat with its sidebar; Back returns to Review. */
function ExitReviewButton() {
  const review = useReviewNavigation();
  return (
    <Button
      size="xs"
      variant="outline"
      className="shrink-0 [-webkit-app-region:no-drag]"
      onClick={review.leave}
    >
      <LogOutIcon aria-hidden />
      Leave Review
    </Button>
  );
}

function ViewTabs(props: { readonly view: ReviewView }) {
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
