import type { ScopedThreadRef } from "@t3tools/contracts";
import { useEffect } from "react";

import { toggleReviewPage } from "../../components/review/reviewWindow";
import { captureBrowser, openMarkup } from "../markup/markupImage";
import { showPageOnRight } from "./pageSurface";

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
  if (which === "side") showPageOnRight(threadRef);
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
      const type = (data as { type?: unknown }).type;
      if (type === "t3-fleet:markup") {
        // A Page picture's "Mark up": only the hub's own image URLs.
        const { src, name } = data as { src?: unknown; name?: unknown };
        if (typeof src === "string" && src.startsWith("/fleet/workpages/images/")) {
          openMarkup(threadRef, { src, name: typeof name === "string" ? name : "page-image" });
        }
        return;
      }
      if (type === "t3-fleet:capture") {
        // A Page line's Capture: the browser beside it, into Markup, saved back as that line's comment.
        const { line } = data as { line?: unknown };
        if (typeof line !== "string" || line.trim() === "") return;
        const reply = event.source;
        void captureBrowser(threadRef).then((shot) => {
          if (shot) openMarkup(threadRef, { ...shot, commentLine: line.slice(0, 300) });
          else
            reply?.postMessage(
              { type: "t3-fleet:capture-failed" },
              { targetOrigin: window.location.origin },
            );
        });
        return;
      }
      if (type !== "t3-fleet:view-key") return;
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
