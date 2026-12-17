import { describe, expect, it } from "vite-plus/test";

import {
  bars,
  coverage,
  dayOf,
  earlier,
  gapLines,
  type History,
  parseHistory,
  parseProgressSearch,
  pickedRange,
  rangeOf,
  rangeText,
} from "./progress.logic";

const TODAY = "2026-12-17"; // a Thursday
const sums = {
  agentRunTimeSumMs: 3_600_000,
  runs: 3,
  costUsd: 1.5,
  runsStillOpen: 0,
  releases: { done: 1, failed: 0 },
  delivered: 4,
  tests: { passed: 2, failed: 1 },
  ownTimeEstimateMs: 600_000,
  endedRunsWithoutTokens: 0,
  runsWithoutPrice: 0,
  runsWithUnpricedSubagents: 0,
};
const since = {
  delivered: "2026-12-04T11:27:07.052Z",
  releases: "2026-12-07T21:59:07.305Z",
  tests: "2026-12-04T11:27:07.052Z",
  runs: "2026-12-03T16:45:42.594Z",
  ownTime: "2026-12-04T11:27:07.052Z",
};
const history = (over: Partial<History> = {}): History => ({
  since,
  pricesKnown: true,
  unpricedModels: [],
  totals: sums,
  before: { from: "2026-12-04T05:00:00.000Z", totals: { ...sums, delivered: 9 } },
  days: [],
  repos: [],
  machines: [],
  ...over,
});
const week = { from: "2026-12-11", to: TODAY };

describe("the range", () => {
  it("is the last 7 days until another is named", () => {
    expect(rangeOf({}, TODAY)).toEqual({ id: "7d", ...week, days: 7 });
    expect(rangeOf({ range: "week" }, TODAY)).toMatchObject({ from: "2026-12-14", days: 4 });
    expect(rangeOf({ range: "month" }, TODAY)).toMatchObject({ from: "2026-12-01", days: 17 });
  });

  it("starts the week on Monday, on a Sunday too", () => {
    expect(rangeOf({ range: "week" }, "2026-12-20").from).toBe("2026-12-14");
    expect(rangeOf({ range: "week" }, "2026-12-21").from).toBe("2026-12-21");
  });

  it("stays on a link's days later, and tells two presets with the same days apart", () => {
    expect(rangeOf({ range: "7d", ...week }, "2026-12-30")).toMatchObject({ id: "dates", ...week });
    const sunday = { from: "2026-12-14", to: "2026-12-20" };
    expect(rangeOf({ range: "week", ...sunday }, "2026-12-20").id).toBe("week");
    expect(rangeOf(sunday, "2026-12-20").id).toBe("7d");
  });

  it("drops dates that aren't a range and keeps the repo", () => {
    expect(parseProgressSearch({ from: "2026-12-17", to: "2026-12-11", repo: "Drawings" })).toEqual(
      { repo: "Drawings" },
    );
    expect(parseProgressSearch({ from: "2026-02-30", to: "2026-03-01", range: "x" })).toEqual({});
    expect(parseProgressSearch({ ...week, range: "dates" })).toEqual({ ...week, range: "dates" });
  });

  it("puts picked dates in order and cuts them to today and what the hub answers", () => {
    expect(pickedRange("2026-12-17", "2026-12-11", TODAY)).toEqual(week);
    expect(pickedRange("2026-12-11", "2027-01-09", TODAY)).toEqual(week);
    expect(pickedRange("2020-01-01", TODAY, TODAY)?.from).toBe("2025-11-13");
    expect(pickedRange("", TODAY, TODAY)).toBeNull();
  });

  it("reads as days, and an instant falls on its New York day", () => {
    expect(rangeText(week)).toBe("Fri 11 Dec to Thu 17 Dec 2026");
    expect(dayOf("2026-12-18T04:59:59Z")).toBe(TODAY);
    expect(dayOf("2026-12-18T05:00:00Z")).toBe("2026-12-18");
  });
});

describe("what isn't there", () => {
  it("is said, never shown as 0", () => {
    expect(coverage(null, week)).toBe("none");
    expect(coverage("2026-12-18T12:00:00Z", week)).toBe("none");
    expect(coverage("2026-12-12T12:00:00Z", week)).toBe("part");
    expect(coverage("2026-12-11T12:00:00Z", week)).toBe("all");
  });

  it("compares only with a time before that has records throughout", () => {
    expect(earlier(history(), "delivered", (t) => t.delivered)).toBe(9);
    expect(earlier(history(), "releases", (t) => t.releases.done)).toBeNull();
    expect(earlier(history({ before: null }), "delivered", (t) => t.delivered)).toBeNull();
  });

  it("says what the numbers leave out", () => {
    expect(gapLines(history(), week)).toEqual([]);
    const machine = { agentRunTimeSumMs: 0, runs: 0, costUsd: null, firstRunAt: null };
    const lines = gapLines(
      history({
        unpricedModels: ["new-model"],
        totals: {
          ...sums,
          endedRunsWithoutTokens: 1,
          runsWithoutPrice: 2,
          runsWithUnpricedSubagents: 3,
          runsStillOpen: 1,
        },
        machines: [
          { ...machine, environmentId: "a", machine: "A", lastRunAt: null },
          { ...machine, environmentId: "b", machine: "B", lastRunAt: "2026-12-17T12:00:00Z" },
        ],
      }),
      { from: "2026-12-04", to: TODAY },
    );
    expect(lines).toEqual([
      "Records start later than this range: releases from 7 Dec.",
      "1 of 2 machines hasn't sent anything yet, so agent time, AI cost and your time read low. A dash means no runs were received.",
      "Left out of the cost: 1 run without token counts; 2 runs on a model without a known price (new-model); subagents inside 3 runs, which can't be priced.",
      "1 run still going counts once ended.",
    ]);
  });

  it("an answer it can't read is no history", () => {
    expect(parseHistory({ totals: {} })).toBeNull();
    expect(parseHistory(history())).not.toBeNull();
  });
});

describe("the bars", () => {
  const days = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, index) => ({
      day: `2026-12-${String(from + index).padStart(2, "0")}`,
      delivered: 1,
    }));

  it("are per day, with no number before there are records", () => {
    const chart = bars({ since, days: days(3, 5) });
    expect(chart.by).toBe("day");
    expect(chart.bars.map(({ label, value }) => [label, value])).toEqual([
      ["Thu 3", null],
      ["Fri 4", 1],
      ["Sat 5", 1],
    ]);
  });

  it("are per week, Monday on, when the days are too many", () => {
    const chart = bars({ since, days: days(1, 31) });
    expect(chart.by).toBe("week");
    expect(chart.bars.map(({ label, value }) => [label, value])).toEqual([
      ["1 Dec", 3],
      ["7 Dec", 7],
      ["14 Dec", 7],
      ["21 Dec", 7],
      ["28 Dec", 4],
    ]);
  });
});
