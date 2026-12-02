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
 * Every chat tab always says where it stands: waiting on you, working, failed, or stopped
 * (finished). Only the switch into a state is worth a notification, and only while you are away.
 */
export function tabMarkOf(input: {
  readonly working: boolean;
  readonly needsInput: boolean;
  readonly failed: boolean;
}): Exclude<TabMark, null> {
  if (input.needsInput) return "needs";
  if (input.working) return "working";
  return input.failed ? "failed" : "done";
}

/** Strips any mark this module put on a title. */
export function bareTitle(title: string): string {
  for (const mark of Object.values(TAB_MARKS)) {
    if (title.startsWith(mark.prefix)) return title.slice(mark.prefix.length);
  }
  return title;
}
