import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import { toggleReviewPage } from "../../components/review/reviewWindow";
import { useRightPanelStore } from "../../rightPanelStore";

/** Alt+T flips the left panel between chat and Page, Alt+Shift+T opens the Page as a right-panel surface. Ctrl+T works where the browser lets a page have it (an installed app window); a normal tab keeps it for "new tab". */
function matchView(event: {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
}): "page" | "side" | null {
  if (event.metaKey || event.key.toLowerCase() !== "t") return null;
  if (event.altKey && !event.ctrlKey) return event.shiftKey ? "side" : "page";
  if (event.ctrlKey && !event.altKey && !event.shiftKey) return "page";
  return null;
}

function apply(which: "page" | "side", threadRef: ScopedThreadRef) {
  if (which === "side") useRightPanelStore.getState().open(threadRef, "page");
  else toggleReviewPage();
}

/** Fleet fork: the view shortcuts, from anywhere in the page and from inside the Page frame. */
export function useReviewViewKeys(enabled: boolean, threadRef: ScopedThreadRef): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window listeners held while mounted
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const which = matchView(event);
      if (which === null) return;
      event.preventDefault();
      apply(which, threadRef);
    };
    // The Page editor is an iframe, so it reports its shortcuts here.
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data: unknown = event.data;
      if (typeof data !== "object" || data === null) return;
      if ((data as { type?: unknown }).type !== "t3-fleet:view-key") return;
      const which = (data as { which?: unknown }).which;
      if (which === "page" || which === "side") apply(which, threadRef);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("message", onMessage);
    };
  }, [enabled, threadRef]);
}
