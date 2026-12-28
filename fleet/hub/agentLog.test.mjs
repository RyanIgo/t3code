import { describe, expect, it } from "vite-plus/test";

import { agentLog, agentLogThreads, sameQuestion, splitByWindow, windowsOf } from "./agentLog.mjs";
import { CHARTER_MARK, CHECKIN_TIMES } from "./charters.mjs";

const DEV = "thread:dev-0001";
const HELPER = "thread:helper-0001";
const NOW = Date.parse("2026-12-25T15:00:00Z");
// Mon 21 Dec to Sat 26 Dec 00:00, New York (EST, UTC-5).
const RANGE = { from: Date.parse("2026-12-21T05:00:00Z"), to: Date.parse("2026-12-26T05:00:00Z") };
const H = 3_600_000;
const at = (iso) => Date.parse(iso);

const charter = (over = {}) => ({
  id: "c",
  number: 4,
  title: "Charter: Precon runs on its own",
  status: "sorted",
  details: `${CHARTER_MARK}\nOutcome: Precon runs on its own.`,
  comments: [],
  updatedAt: "2026-12-23T12:00:00Z",
  ...over,
});
const milestone = (over = {}) => ({
  id: "m1",
  number: 5,
  title: "M1 Bid import: bids land by themselves",
  status: "test",
  details: "Charter: #4",
  helper: { thread: HELPER },
  comments: [
    { id: "b", by: "agent", text: "building: start", at: "2026-12-23T13:00:00Z" },
    {
      id: "g",
      by: "agent",
      text: "Merged into the dev branch at abc: x",
      at: "2026-12-23T22:00:00Z",
    },
  ],
  updatedAt: "2026-12-23T22:00:00Z",
  ...over,
});
const run = (thread, from, to, over = {}) => ({
  thread_id: thread,
  model: "m",
  started_ms: at(from),
  ended_ms: to === null ? null : at(to),
  input_tokens: 10,
  output_tokens: 1,
  ...over,
});
const log = (items, runs, costOf = () => 2) =>
  agentLog({
    workItems: { [DEV]: { items } },
    appOf: () => "Precon",
    environmentOf: () => "env-1",
    runs,
    costOf,
    range: RANGE,
    nowMs: NOW,
  });

describe("windows", () => {
  it("names one window between each check-in, overnight and the weekend", () => {
    expect(windowsOf(CHECKIN_TIMES).map((w) => w.label)).toEqual([
      "9:00–12:30",
      "12:30–4:00",
      "4:00 to next 9:00",
      "Weekend",
    ]);
  });

  it("splits time at the check-ins and counts Saturday and Sunday as the weekend", () => {
    // Wed 8:00–10:00 New York.
    expect(
      splitByWindow(at("2026-12-23T13:00:00Z"), at("2026-12-23T15:00:00Z"), CHECKIN_TIMES),
    ).toEqual({
      overnight: H,
      "09:00": H,
    });
    // Wed 12:00–17:00 New York.
    expect(
      splitByWindow(at("2026-12-23T17:00:00Z"), at("2026-12-23T22:00:00Z"), CHECKIN_TIMES),
    ).toEqual({
      "09:00": H / 2,
      "12:30": 3.5 * H,
      overnight: H,
    });
    // Sat 10:00–11:00 New York.
    expect(
      splitByWindow(at("2026-12-26T15:00:00Z"), at("2026-12-26T16:00:00Z"), CHECKIN_TIMES),
    ).toEqual({
      weekend: H,
    });
  });
});

describe("agent log", () => {
  it("counts a milestone's helper runs from its first check-in to its merge, split by window, with spend", () => {
    const [entry] = log(
      [charter(), milestone()],
      [
        run(HELPER, "2026-12-23T14:00:00Z", "2026-12-23T15:00:00Z"), // 9–10, counted
        run(HELPER, "2026-12-23T12:00:00Z", "2026-12-23T14:00:00Z"), // half before building
        run(HELPER, "2026-12-23T23:00:00Z", "2026-12-24T00:00:00Z"), // after the merge
        run(HELPER, "2026-12-23T18:00:00Z", null), // still open
        run(DEV, "2026-12-23T18:00:00Z", "2026-12-23T19:00:00Z"), // another chat's
      ],
    );
    expect(entry.agentMs).toBe(2 * H);
    expect(entry.byWindow).toMatchObject({ overnight: H, "09:00": H });
    // Each run costs 2; the second only half counted.
    expect(entry.costUsd).toBe(3);
    expect(entry.rows[0]).toMatchObject({ label: "M1", name: "Bid import", agentMs: 2 * H });
    expect(entry.rows[0].outcome).toBe("merged Wed 5:00 PM");
    expect(entry.week).toBe("M1 landed.");
  });

  it("counts a minute on a chat once when two of its milestones are open at the same time", () => {
    const first = milestone({ helper: undefined });
    const second = milestone({
      id: "m2",
      number: 6,
      title: "M2 Leveling",
      helper: undefined,
      comments: [{ id: "b2", by: "agent", text: "building: next", at: "2026-12-23T14:30:00Z" }],
    });
    const [entry] = log(
      [charter(), first, second],
      [run(DEV, "2026-12-23T14:00:00Z", "2026-12-23T15:00:00Z")],
    );
    expect(entry.agentMs).toBe(H);
    expect(entry.rows.map((r) => r.agentMs)).toEqual([H / 2, H / 2]);
  });

  it("follows the charter's own check-in times", () => {
    const [entry] = log(
      [charter({ details: `${CHARTER_MARK}\nCheck-ins: 8:00, 17:00` }), milestone()],
      [run(HELPER, "2026-12-23T14:00:00Z", "2026-12-23T15:00:00Z")],
    );
    expect(entry.windows.map((w) => w.label)).toEqual([
      "8:00–5:00",
      "5:00 to next 8:00",
      "Weekend",
    ]);
    expect(entry.byWindow).toMatchObject({ "08:00": H });
  });

  it("leaves spend unknown when no run is priced", () => {
    const [entry] = log(
      [charter(), milestone()],
      [run(HELPER, "2026-12-23T14:00:00Z", "2026-12-23T15:00:00Z")],
      () => null,
    );
    expect(entry.costUsd).toBeNull();
  });

  it("reads the threads it needs: helpers, or the charter's chat for a milestone without one", () => {
    const plain = milestone({ id: "m2", number: 6, title: "M2 x", helper: undefined });
    expect(
      agentLogThreads({ [DEV]: { items: [charter(), milestone(), plain] } }, NOW).toSorted(),
    ).toEqual([DEV, HELPER].toSorted());
  });
});

describe("context", () => {
  const q = (id, text, asked, answer) => ({
    id,
    kind: "question",
    text,
    at: asked,
    ...(answer ? { answer } : {}),
  });

  it("counts answers from the hub, answers in the chat, failed cards and repeated questions", () => {
    const m = milestone({
      comments: [
        ...milestone().comments,
        q("q1", "Show closed bids by default on the list?", "2026-12-22T14:00:00Z", {
          text: "no",
          at: "2026-12-22T15:00:00Z",
        }),
        q("q2", "Which bucket for alternates?", "2026-12-22T14:00:00Z", {
          text: "own",
          at: "2026-12-22T16:00:00Z",
          via: "his answer to the question pop-up in the chat",
        }),
        q("q3", "Should closed bids show by default?", "2026-12-24T14:00:00Z"),
        { id: "t1", kind: "test", text: "Open the list", at: "2026-12-23T23:00:00Z" },
        {
          id: "r1",
          kind: "result",
          testId: "t1",
          outcome: "fail",
          text: "Totals wrong",
          at: "2026-12-24T01:00:00Z",
        },
        { id: "r2", kind: "result", testId: "t1", outcome: "pass", at: "2026-12-24T03:00:00Z" },
      ],
    });
    const [entry] = log([charter(), m], []);
    expect(entry.context).toMatchObject({ answered: 2, fromHub: 1, held: false });
    expect(entry.context.inChat).toMatchObject([
      { text: "Which bucket for alternates?", where: "in the chat" },
    ]);
    expect(entry.context.corrections).toMatchObject([
      { item: "M1", text: "Totals wrong", fixed: true },
    ]);
    expect(entry.context.reAsks.map((a) => a.text)).toEqual([
      "Should closed bids show by default?",
    ]);
    expect(entry.review).toEqual({ averageMs: 2 * H, cards: 1 });
    expect(entry.rows[0].outcome).toBe("merged Wed 5:00 PM · you passed it Wed");
  });

  it("doesn't count a milestone merged before the week as landed in it", () => {
    const old = milestone({
      comments: [
        { id: "b", by: "agent", text: "building: start", at: "2026-12-14T13:00:00Z" },
        {
          id: "g",
          by: "agent",
          text: "Merged into the dev branch at abc: x",
          at: "2026-12-15T13:00:00Z",
        },
      ],
      status: "agent",
    });
    const [entry] = log([charter(), old], []);
    expect(entry.rows[0].outcome).toBe("merged, still open");
    expect(entry.week).toBe("nothing landed.");
  });

  it("doesn't call it held when most answers needed the chat, and keeps linked questions whole", () => {
    const doc = "https://claude.ai/artifact/FcJop#c8";
    const asked = (id, text) =>
      q(id, text, "2026-12-22T14:00:00Z", {
        text: "ok",
        at: "2026-12-22T15:00:00Z",
        via: "his answer to the question pop-up in the chat",
      });
    const m = milestone({
      comments: [
        ...milestone().comments,
        asked("a", `Charter length (v3 8.1, ${doc})?`),
        asked("b", "Which bucket?"),
      ],
    });
    const [entry] = log([charter(), m], []);
    expect(entry.context.held).toBe(false);
    expect(entry.context.inChat[0].text).toBe("Charter length (v3 8.1)?");
  });

  it("has no verdict when nothing was asked or checked", () => {
    const [entry] = log([charter(), milestone()], []);
    expect(entry.context.held).toBeNull();
  });

  it("tells a repeated question from a different one", () => {
    expect(
      sameQuestion("Show closed bids by default?", "Should closed bids show by default?"),
    ).toBe(true);
    expect(sameQuestion("Show closed bids by default?", "Which bucket for alternates?")).toBe(
      false,
    );
    // Regression: two questions citing the same page are not the same question.
    const doc = "https://claude.ai/artifact/FcJopJDXPso3VkC8QebAxD#c89513fd-fb65";
    expect(
      sameQuestion(`Charter length (v3 8.1, ${doc})?`, `Who drafts a charter (v3 8.3, ${doc})?`),
    ).toBe(false);
  });
});
