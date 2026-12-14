import type { PullRequestState } from "@t3tools/contracts";

import { FLEET_GROUP_NAMES, type FleetGroup } from "../sidebar/fleetSidebarData";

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

/**
 * The review guide's role line under the one chat page's breadcrumb. With `namedAbove` it keeps
 * only the role: the breadcrumb already names the repo, the ticket and the chat.
 */
export function guideRoleLine(input: {
  readonly onHub: boolean;
  readonly chat: {
    readonly group: FleetGroup;
    readonly app: string | null;
    readonly label: string | null;
  } | null;
  readonly namedAbove: boolean;
}): string {
  const { chat } = input;
  if (!input.onHub) return "Agent role unknown (not opened from the hub)";
  if (chat === null || chat.group === "other") return "No agent role";
  const role = chat.group === "tickets" ? "Ticket agent" : FLEET_GROUP_NAMES[chat.group];
  if (input.namedAbove) return role;
  return [role, chat.app, chat.group === "tickets" ? chat.label : null].filter(Boolean).join(" · ");
}
