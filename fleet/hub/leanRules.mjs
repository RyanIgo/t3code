// What the lean Work Items list keeps, shared by the hub (itemsDelta.mjs) and the web (workItems.ts),
// so the comments the hub leaves out are never ones a screen shows as open.

/** The most items a page asks to keep whole (with their history) at once. */
export const WHOLE_ITEMS_MAX = 20;

/**
 * A comment still open for Rigo: an untested check or an unanswered question that isn't with the
 * dev thread. Takes the hub's comments (routed, escalatedAt) or the web's (withDev).
 * @param {{ id: string, kind: string, testId?: string | null, withdrawnAt?: unknown, answer?: unknown, withDev?: boolean, routed?: unknown, escalatedAt?: unknown }} comment
 * @param {ReadonlySet<string>} tested the ids of checks with a result
 */
export function isOpenComment(comment, tested) {
  if (comment.withdrawnAt) return false;
  if (comment.kind === "test") return !tested.has(comment.id);
  if (comment.kind !== "question" || comment.answer) return false;
  const withDev = comment.withDev ?? (Boolean(comment.routed) && !comment.escalatedAt);
  return !withDev;
}

/**
 * The ids of checks with a result.
 * @param {ReadonlyArray<{ kind: string, testId?: string | null }>} comments
 */
export function testedIds(comments) {
  return new Set(
    comments.filter((c) => c.kind === "result" && c.testId).map((c) => String(c.testId)),
  );
}
