import type { PullRequestListEntry } from "@t3tools/contracts";

/**
 * Fleet fork: sorted by Merge readiness, the pull request list groups by what stands between each
 * pull request and a merge, most actionable first. Each keeps its readiness order inside its group.
 */
const READINESS_GROUPS = [
  { key: "readyToMerge", label: "Ready to merge" },
  { key: "checksRunning", label: "Checks running" },
  { key: "checksFailing", label: "Checks failing" },
  { key: "conflicts", label: "Conflicts or behind" },
  { key: "changesRequested", label: "Changes requested" },
  { key: "notKnownYet", label: "Mergeability not known yet" },
  { key: "draft", label: "Draft" },
  { key: "closed", label: "Merged or closed" },
] as const;

export type ReadinessKey = (typeof READINESS_GROUPS)[number]["key"];

export function readinessOf(entry: PullRequestListEntry): ReadinessKey {
  if (entry.state !== "open") return "closed";
  if (entry.isDraft) return "draft";
  if (entry.mergeability === "conflicting" || entry.rebaseRequired) return "conflicts";
  if (entry.checksState === "failing") return "checksFailing";
  if (entry.reviewDecision === "changes-requested") return "changesRequested";
  if (entry.checksState === "pending") return "checksRunning";
  if (entry.mergeability === "mergeable") return "readyToMerge";
  return "notKnownYet";
}

/** The entries of every group, regrouped by readiness; empty groups are left out. */
export function groupByReadiness<Entry extends PullRequestListEntry>(
  groups: ReadonlyArray<{ readonly entries: ReadonlyArray<Entry> }>,
): Array<{ key: ReadinessKey; label: string; entries: Entry[] }> {
  const buckets = new Map<ReadinessKey, Entry[]>();
  for (const entry of groups.flatMap((group) => group.entries)) {
    const key = readinessOf(entry);
    buckets.set(key, [...(buckets.get(key) ?? []), entry]);
  }
  return READINESS_GROUPS.flatMap(({ key, label }) => {
    const entries = buckets.get(key);
    return entries ? [{ key, label, entries }] : [];
  });
}
