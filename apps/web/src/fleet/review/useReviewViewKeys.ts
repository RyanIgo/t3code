import { useEffect } from "react";

import { toggleReviewItems } from "../../components/review/reviewWindow";

/** Alt+T flips the left panel between the chat and its Work Items (the old Page and its Alt+Shift+T are retired, #5). Ctrl+T works where the browser lets a page have it (an installed app window); a normal tab keeps it for "new tab". */
function matchView(event: {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}): boolean {
  if (event.metaKey || event.key.toLowerCase() !== "t" || event.shiftKey) return false;
  return event.altKey !== event.ctrlKey;
}

/** Fleet fork: the view shortcut, from anywhere in the Review tab. */
export function useReviewViewKeys(enabled: boolean): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window listeners held while mounted
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (!matchView(event)) return;
      event.preventDefault();
      toggleReviewItems();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled]);
}
