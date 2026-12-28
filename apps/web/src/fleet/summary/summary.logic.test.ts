import { describe, expect, it } from "vite-plus/test";

import {
  agentTimeText,
  contextText,
  milestonesText,
  parseSummary,
  weekRange,
} from "./summary.logic";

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

describe("the agent log (#233)", () => {
  const context = {
    answered: 10,
    fromHub: 9,
    inChat: [],
    corrections: [],
    reAsks: [],
    held: true as boolean | null,
  };
  const entry = {
    title: "Precon split",
    app: "Precon",
    threadId: "thread:dev",
    environmentId: null,
    number: 1,
    milestones: { done: 0, total: 1 },
    windows: [{ key: "09:00", label: "9:00–12:30" }],
    agentMs: 60_000,
    costUsd: null,
    byWindow: { "09:00": 60_000 },
    week: "nothing landed.",
    rows: [],
    review: null,
    context,
  };
  const goalsOnly = { goals: [], shipped: [], spend: null, decisions: [] };

  it("reads a summary with or without the log", () => {
    expect(parseSummary(goalsOnly)?.agentLog).toBeUndefined();
    expect(parseSummary({ ...goalsOnly, agentLog: [entry] })?.agentLog?.[0]?.title).toBe(
      "Precon split",
    );
    expect(parseSummary({ ...goalsOnly, agentLog: [{ ...entry, agentMs: "1" }] })).toBeNull();
  });

  it("says agent time in minutes under an hour, hours above", () => {
    expect(agentTimeText(0)).toBe("–");
    expect(agentTimeText(20_000)).toBe("1m");
    expect(agentTimeText(41 * 60_000)).toBe("41m");
    expect(agentTimeText(156 * 60_000)).toBe("2.6h");
  });

  it("says whether the context held", () => {
    expect(contextText(context)).toEqual({
      headline: "Held",
      tone: "good",
      line: "9 of 10 answered without opening the chat",
    });
    const slip = { item: "M1", number: 2, text: "x", at: "2026-12-23T12:00:00Z" };
    expect(
      contextText({
        ...context,
        held: false,
        corrections: [
          { ...slip, fixed: true },
          { ...slip, fixed: false },
        ],
        reAsks: [slip],
      }),
    ).toEqual({ headline: "Slipped", tone: "warn", line: "2 corrections, 1 re-ask" });
    const inChat = { item: "M1", number: 2, text: "x", at: "2026-12-23T12:00:00Z" };
    expect(
      contextText({ ...context, fromHub: 0, answered: 1, inChat: [inChat], held: false }).line,
    ).toBe("1 of 1 answered outside the hub");
    expect(contextText({ ...context, answered: 0, held: null }).headline).toBe("No asks");
  });
});
