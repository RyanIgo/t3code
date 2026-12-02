import type { PullRequestListEntry } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { groupByReadiness, readinessOf } from "./readinessGroups";

const pr = (over: Partial<PullRequestListEntry>) =>
  ({
    state: "open",
    isDraft: false,
    mergeability: "mergeable",
    checksState: "passing",
    number: 1,
    ...over,
  }) as PullRequestListEntry;

describe("readinessOf", () => {
  it("puts the blocker that needs action first", () => {
    expect(readinessOf(pr({}))).toBe("readyToMerge");
    expect(readinessOf(pr({ checksState: undefined }))).toBe("readyToMerge");
    expect(readinessOf(pr({ isDraft: true, checksState: "failing" }))).toBe("draft");
    expect(readinessOf(pr({ mergeability: "conflicting", checksState: "failing" }))).toBe(
      "conflicts",
    );
    expect(readinessOf(pr({ checksState: "failing" }))).toBe("checksFailing");
    expect(readinessOf(pr({ checksState: "pending" }))).toBe("checksRunning");
    expect(readinessOf(pr({ mergeability: "unknown" }))).toBe("notKnownYet");
    expect(readinessOf(pr({ state: "merged" }))).toBe("closed");
  });
});

describe("groupByReadiness", () => {
  it("regroups across groups in a fixed order, keeping order inside each and dropping empty ones", () => {
    const groups = [
      { entries: [pr({ number: 1, checksState: "failing" }), pr({ number: 2 })] },
      { entries: [pr({ number: 3 }), pr({ number: 4, isDraft: true })] },
    ];
    expect(
      groupByReadiness(groups).map((group) => [group.key, group.entries.map((e) => e.number)]),
    ).toEqual([
      ["readyToMerge", [2, 3]],
      ["checksFailing", [1]],
      ["draft", [4]],
    ]);
  });
});
