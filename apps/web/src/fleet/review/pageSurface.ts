import type { ScopedThreadRef } from "@t3tools/contracts";

import { setReviewView } from "../../components/review/reviewWindow";
import { useRightPanelStore } from "../../rightPanelStore";

/**
 * Fleet fork: shows the chat's Page as a right-panel surface (one per thread, reused). The left
 * panel goes back to the chat so the Page never shows twice.
 */
export function showPageOnRight(threadRef: ScopedThreadRef): void {
  setReviewView("chat");
  useRightPanelStore.getState().open(threadRef, "page");
}

/** Fleet fork: the left panel took the Page, so the right panel lets its copy go. */
export function closePageOnRight(threadRef: ScopedThreadRef): void {
  useRightPanelStore.getState().closeSurface(threadRef, "page");
}
