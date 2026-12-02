import { cn } from "~/lib/utils";

import {
  setReviewView,
  type ReviewView,
  useReviewView,
} from "../../components/review/reviewWindow";
import { useHubSidebar } from "../sidebar/fleetSidebarData";

const VIEWS: ReadonlyArray<{
  readonly value: ReviewView;
  readonly label: string;
  readonly hint: string;
}> = [
  { value: "chat", label: "Chat", hint: "Alt+T" },
  { value: "page", label: "Page", hint: "Alt+T" },
  { value: "side", label: "Side", hint: "Alt+Shift+T" },
];

/** Fleet fork: Chat | Page | Side switch for the chat's Page, shown in the Review tab's chat header. */
export function ReviewViewSwitch() {
  const view = useReviewView();
  const onHub = useHubSidebar() !== null;
  if (!onHub) return null;
  return (
    <div
      role="tablist"
      aria-label="Chat or Page (Alt+T)"
      className="flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5 [-webkit-app-region:no-drag]"
    >
      {VIEWS.map(({ value, label, hint }) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={view === value}
          aria-label={`${label} (${hint})`}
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
      ))}
    </div>
  );
}
