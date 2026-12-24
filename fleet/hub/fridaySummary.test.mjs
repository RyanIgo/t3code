import { describe, expect, it } from "vite-plus/test";

import { CHARTER_MARK } from "./charters.mjs";
import { fridaySummary, outcomeLines, plain } from "./fridaySummary.mjs";

const DEV = "thread:dev-0001";
const NOW = Date.parse("2026-12-25T15:00:00Z");
const RANGE = { from: Date.parse("2026-12-21T05:00:00Z"), to: Date.parse("2026-12-26T05:00:00Z") };
const THIS_WEEK = "2026-12-23T12:00:00Z";
const LAST_WEEK = "2026-12-15T12:00:00Z";

const charter = (over = {}) => ({
  id: "c",
  number: 4,
  title: "Charter: Precon runs on its own",
  status: "sorted",
  details: `${CHARTER_MARK}\nOutcome: Precon runs on its own.`,
  comments: [],
  updatedAt: THIS_WEEK,
  ...over,
});
const milestone = (number, over = {}) => ({
  id: `m${number}`,
  number,
  title: `Part ${number}`,
  status: "added",
  details: "Charter: #4",
  comments: [],
  updatedAt: THIS_WEEK,
  ...over,
});
const merged = (at) => ({ by: "agent", text: "Merged into the dev branch at abc123: x", at });
const question = (item, over = {}) => ({
  id: `${DEV}:${item.id}:q-1`,
  threadId: DEV,
  environmentId: "env-1",
  app: "Precon",
  item: { id: item.id, number: item.number, title: item.title },
  kind: "question",
  type: "question",
  text: "Show closed bids by default?",
  at: THIS_WEEK,
  ...over,
});

const summary = (over = {}) =>
  fridaySummary({
    workItems: {},
    pages: {},
    needs: [],
    appOf: () => "Precon",
    environmentOf: () => "env-1",
    totals: { costUsd: 41.5, agentRunTimeSumMs: 7_200_000, runs: 12 },
    pricesKnown: true,
    range: RANGE,
    nowMs: NOW,
    ...over,
  });

describe("the Friday summary", () => {
  it("rates a charter green with its milestones once one finished this week, and names the next", () => {
    const items = [
      charter(),
      milestone(5, { status: "done", comments: [merged(THIS_WEEK)] }),
      milestone(6),
    ];
    const [goal] = summary({ workItems: { [DEV]: { items } } }).goals;
    expect(goal).toMatchObject({
      kind: "charter",
      title: "Precon runs on its own",
      status: "green",
      why: "One milestone finished this week; next: Part 6.",
      milestones: { done: 1, total: 2 },
      number: 4,
      environmentId: "env-1",
    });
  });

  it("rates it amber when a decision of his waits, red when a question stops it", () => {
    const items = [charter(), milestone(5, { comments: [merged(THIS_WEEK)] })];
    const asked = summary({ workItems: { [DEV]: { items } }, needs: [question(items[1])] });
    expect(asked.goals[0]).toMatchObject({
      status: "amber",
      why: "Moving, but one decision waits on you.",
    });
    const stopped = summary({
      workItems: { [DEV]: { items } },
      needs: [question(items[1], { type: "blocking" })],
    });
    expect(stopped.goals[0]).toMatchObject({
      status: "red",
      why: "Stopped until you answer one question.",
    });
  });

  it("rates it red when nothing moved for days, amber when nothing finished this week", () => {
    const quiet = [charter(), milestone(5, { updatedAt: LAST_WEEK })];
    expect(summary({ workItems: { [DEV]: { items: quiet } } }).goals[0].status).toBe("red");
    const busy = [charter(), milestone(5)];
    expect(summary({ workItems: { [DEV]: { items: busy } } }).goals[0]).toMatchObject({
      status: "amber",
      why: "Working, but no milestone finished this week.",
    });
  });

  it("shows a repo's Now objective only when the repo has no charter, rated by what shipped", () => {
    const pages = {
      Precon: { objectives: { now: ["Split from Drawings (https://example.com/plan)"] } },
      Drawings: { objectives: { now: ["Drawings only", "Faster sheet search"] } },
      Materials: { objectives: { now: [] } },
    };
    const workItems = {
      [DEV]: { items: [charter(), milestone(5)] },
      "thread:draw": {
        items: [],
        batches: [{ status: "used", usedAt: THIS_WEEK, summary: "Sheets load faster" }],
      },
    };
    const { goals } = summary({
      workItems,
      pages,
      appOf: (thread) => (thread === DEV ? "Precon" : "Drawings"),
    });
    expect(goals.map((goal) => [goal.kind, goal.app, goal.title, goal.status])).toEqual([
      ["charter", "Precon", "Precon runs on its own", "amber"],
      ["objective", "Drawings", "Drawings only", "green"],
    ]);
    expect(goals[1]).toMatchObject({ more: ["Faster sheet search"], milestones: null });
  });

  it("lists what shipped this week as each release's plain lines, per repo", () => {
    const workItems = {
      [DEV]: {
        items: [],
        batches: [
          {
            status: "used",
            usedAt: THIS_WEEK,
            summary: "Bids load faster; Leveling keeps alternates",
          },
          { status: "used", usedAt: LAST_WEEK, summary: "Old news" },
          { status: "approved", usedAt: null, summary: "Not out yet" },
        ],
      },
    };
    expect(summary({ workItems }).shipped).toEqual([
      {
        app: "Precon",
        releases: 1,
        lines: ["Bids load faster", "Leveling keeps alternates"],
        more: 0,
      },
    ]);
  });

  it("keeps only his decisions, linked to their items, and the week's spend", () => {
    const item = milestone(5);
    const needs = [
      question(item),
      { ...question(item), id: "stall", stalled: true, type: "blocking" },
      { ...question(item), id: "batch", item: null, batch: "next-3", type: "pre-release" },
      { ...question(item), id: "live", type: "post-release" },
    ];
    const result = summary({ needs });
    expect(result.decisions).toEqual([
      {
        id: `${DEV}:m5:q-1`,
        app: "Precon",
        text: "Show closed bids by default?",
        type: "question",
        threadId: DEV,
        environmentId: "env-1",
        number: 5,
        item: "Part 5",
        at: THIS_WEEK,
      },
    ]);
    expect(result.spend).toEqual({
      costUsd: 41.5,
      agentMs: 7_200_000,
      runs: 12,
      pricesKnown: true,
    });
  });

  it("reads a release's summary as outcomes: no PR numbers, no release steps", () => {
    expect(
      outcomeLines(
        "Rigo pressed Deploy; Search is faster (#129); PR cfe-drawings #12: sheets load (test only; no DNS); Merge PR #3 into main",
      ),
    ).toEqual(["Search is faster", "sheets load (test only; no DNS)"]);
  });

  it("names a charter without its prefix or details pasted into its title", () => {
    const items = [charter({ title: `Drawings: Procore source ${CHARTER_MARK} Outcome: x` })];
    expect(summary({ workItems: { [DEV]: { items } } }).goals[0].title).toBe(
      "Drawings: Procore source",
    );
  });

  it("writes one plain line: no links, long text cut", () => {
    expect(plain("Go live (https://x.y/z) now  see https://a.b")).toBe("Go live now see");
    expect(plain("a".repeat(200), 10)).toBe(`${"a".repeat(9)}…`);
  });
});
