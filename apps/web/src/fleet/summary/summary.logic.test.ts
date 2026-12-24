import { describe, expect, it } from "vite-plus/test";

import { milestonesText, parseSummary, weekRange } from "./summary.logic";

describe("the Friday summary's rules", () => {
  it("shows this week from Monday and last week Monday to Sunday, in New York days", () => {
    // Friday 25 Dec, 10:00 in New York.
    const friday = new Date("2026-12-25T15:00:00Z");
    expect(weekRange("this", friday)).toEqual({ from: "2026-12-21", to: "2026-12-25" });
    expect(weekRange("last", friday)).toEqual({ from: "2026-12-14", to: "2026-12-20" });
    // 00:30 on Monday in New York starts the new week.
    expect(weekRange("this", new Date("2026-12-28T05:30:00Z"))).toEqual({
      from: "2026-12-28",
      to: "2026-12-28",
    });
  });

  it("reads the hub's answer and refuses one that isn't a summary", () => {
    const body = {
      goals: [
        {
          kind: "charter",
          app: "Precon",
          title: "Precon runs on its own",
          status: "amber",
          why: "Working, but no milestone finished this week.",
          milestones: { done: 1, total: 3 },
          threadId: "t",
          environmentId: null,
          number: 4,
        },
      ],
      shipped: [{ app: "Precon", releases: 1, lines: ["Bids load faster"], more: 0 }],
      spend: { costUsd: null, agentMs: 0, runs: 0, pricesKnown: true },
      decisions: [],
    };
    expect(parseSummary(body)?.goals[0]?.status).toBe("amber");
    expect(parseSummary({ ...body, goals: [{ ...body.goals[0], status: "blue" }] })).toBeNull();
  });

  it("counts milestones in words", () => {
    expect(milestonesText({ done: 1, total: 1 })).toBe("1 of 1 milestone done");
    expect(milestonesText({ done: 2, total: 5 })).toBe("2 of 5 milestones done");
  });
});
