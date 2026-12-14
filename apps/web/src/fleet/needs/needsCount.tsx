import { cn } from "~/lib/utils";

import { useReviewQueueOn, withoutTests } from "../reviewQueue/reviewQueueData";
import { type NeedsCount, useNeeds } from "./needsData";

/**
 * Fleet fork (#95 choice 3, Rigo 2026-12-10): one Needs you number everywhere (the sidebar, the
 * desktop home, the phone's Now and its tab badge): questions + approvals + problems + test cards,
 * counted once by the hub, with the groups shown inside it.
 */

/** The groups inside the number, in reading order; empty ones are left out. */
export function needsGroups(
  count: NeedsCount,
): ReadonlyArray<{ readonly key: string; readonly label: string; readonly n: number }> {
  return [
    { key: "answer", label: "Answer", n: count.answer },
    { key: "approve", label: "Approve", n: count.approve },
    { key: "problems", label: "Problems", n: count.problems },
    { key: "test", label: "Test", n: count.test },
  ].filter((group) => group.n > 0);
}

/** "Answer 3 · Approve 1 · Test 2", or "" when nothing waits. */
export const needsGroupsText = (count: NeedsCount): string =>
  needsGroups(count)
    .map((group) => `${group.label} ${group.n}`)
    .join(" · ");

/**
 * The one Needs you count once the hub gives it; null until then (the screens keep their own
 * counts). Every screen reads the same hub list, so they show the same number.
 */
export function useNeedsYouCount(): NeedsCount | null {
  const count = useNeeds().count ?? null;
  // with the review queue on, test cards wait there, not in Needs you.
  const reviewQueue = useReviewQueueOn();
  return count && reviewQueue ? withoutTests(count) : count;
}

/** The groups line under a Needs you heading. */
export function NeedsGroupsLine(props: {
  readonly count: NeedsCount;
  readonly className?: string;
}) {
  const text = needsGroupsText(props.count);
  if (!text) return null;
  return (
    <span
      data-needs-groups=""
      className={cn("text-xs font-normal text-muted-foreground", props.className)}
    >
      {text}
    </span>
  );
}
