/** Fleet fork: what a chat's browser tab shows, from the chat's state. */

export type TabMark = "working" | "needs" | "failed" | "done" | null;

export const TAB_MARKS: Record<
  Exclude<TabMark, null>,
  { prefix: string; color: string; glyph: string }
> = {
  working: { prefix: "⋯ ", color: "#2563eb", glyph: "dots" },
  needs: { prefix: "? ", color: "#d97706", glyph: "?" },
  failed: { prefix: "! ", color: "#dc2626", glyph: "!" },
  done: { prefix: "✓ ", color: "#16a34a", glyph: "check" },
};

/**
 * Working and waiting-on-you show whenever they are true, in front or behind. A finish or a
 * failure shows only when it happened while you were away, until you come back to the tab.
 */
export function nextTabMark(input: {
  readonly working: boolean;
  readonly needsInput: boolean;
  readonly failed: boolean;
  readonly justStopped: boolean;
  readonly away: boolean;
  readonly current: TabMark;
}): TabMark {
  if (input.needsInput) return "needs";
  if (input.working) return "working";
  if (input.justStopped && input.away) return input.failed ? "failed" : "done";
  if (input.current === "done" || input.current === "failed")
    return input.away ? input.current : null;
  return null;
}

/** Strips any mark this module put on a title. */
export function bareTitle(title: string): string {
  for (const mark of Object.values(TAB_MARKS)) {
    if (title.startsWith(mark.prefix)) return title.slice(mark.prefix.length);
  }
  return title;
}
