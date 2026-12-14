import type { PullRequestState } from "@t3tools/contracts";

/** Fleet fork: the mic always in the composer, merged PR tabs close, a header without repeats. */
export const CHAT_PAGE_BITS_FLAG = "0a096d45fe14";

/**
 * A pull request tab closes once it watched its PR merge. One opened on an already merged PR
 * (unknown, then merged) stays, so merged PRs can still be looked at.
 */
export function pullRequestJustMerged(
  previous: PullRequestState | null,
  next: PullRequestState | null,
): boolean {
  return previous === "open" && next === "merged";
}
