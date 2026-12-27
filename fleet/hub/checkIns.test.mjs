import { describe, expect, it } from "vite-plus/test";

import {
  carriedOver,
  checkInDue,
  earlyFinishes,
  nextCheckIn,
  planCheckInAlerts,
  whenOf,
  withCheckIns,
} from "./checkIns.mjs";
import { planAlert } from "./push.mjs";

// New York is UTC-5 in December: 9:00 = 14:00Z, 12:30 = 17:30Z, 16:00 = 21:00Z.
const ny = (day, time) => Date.parse(`2026-12-${day}T${time}:00.000-05:00`);
const iso = (ms) => new Date(ms).toISOString();
// 2026-12-23 is a Wednesday; the 25th a Friday, the 26th and 27th the weekend.
const WED = "23";
const FRI = "25";
const SAT = "26";
const MON = "28";

describe("which asks alert now", () => {
  it("is now where work has stopped, a release waits or a chat waits on Allow", () => {
    expect(whenOf({ type: "blocking", kind: "stuck" })).toBe("now");
    expect(whenOf({ type: "pre-release", kind: "approval", batch: "next-97" })).toBe("now");
    expect(whenOf({ type: "question", kind: "question", chatAsk: "a1", text: "Allow? push" })).toBe(
      "now",
    );
  });

  it("waits for the check-in for questions the agent goes on past and after-release checks", () => {
    expect(whenOf({ type: "question", kind: "question" })).toBe("checkin");
    expect(whenOf({ type: "post-release", kind: "question" })).toBe("checkin");
    expect(
      whenOf({ type: "question", kind: "question", chatAsk: "a1", text: "Keep 14 days?" }),
    ).toBe("checkin");
  });
});

describe("check-in times", () => {
  it("are 9:00, 12:30 and 4:00 in New York on a weekday", () => {
    expect(nextCheckIn(ny(WED, "08:00"))).toEqual({ slot: ny(WED, "09:00"), time: "09:00" });
    expect(nextCheckIn(ny(WED, "09:00"))).toEqual({ slot: ny(WED, "12:30"), time: "12:30" });
    expect(nextCheckIn(ny(WED, "13:00"))).toEqual({ slot: ny(WED, "16:00"), time: "16:00" });
  });

  it("roll from 4:00 to 9:00 the next morning, and past the weekend to Monday", () => {
    expect(nextCheckIn(ny(WED, "16:30")).slot).toBe(ny("24", "09:00"));
    expect(nextCheckIn(ny(FRI, "16:30")).slot).toBe(ny(MON, "09:00"));
    expect(nextCheckIn(ny(SAT, "10:00")).slot).toBe(ny(MON, "09:00"));
  });

  it("are due only in the hour after their time, never on a weekend", () => {
    expect(checkInDue(ny(WED, "12:31"))).toEqual({ slot: ny(WED, "12:30"), time: "12:30" });
    expect(checkInDue(ny(WED, "14:00"))).toBeNull();
    expect(checkInDue(ny(SAT, "09:05"))).toBeNull();
  });

  it("mark what was open at a check-in on an earlier day as carried over", () => {
    const nextMorning = ny("24", "09:00");
    // Open at Wednesday's 4:00 check-in: carried to Thursday 9:00.
    expect(carriedOver(iso(ny(WED, "10:00")), nextMorning)).toBe(true);
    // Came in after 4:00: Thursday 9:00 is its first check-in.
    expect(carriedOver(iso(ny(WED, "17:00")), nextMorning)).toBe(false);
    // Skipped at 9:00, it rolls to 12:30 the same day, not carried over.
    expect(carriedOver(iso(ny("24", "08:00")), ny("24", "12:30"))).toBe(false);
  });
});

describe("the check-in summary", () => {
  it("tags each row and counts what waits for the next check-in", () => {
    const view = {
      needs: [
        { id: "a", type: "blocking", kind: "stuck", at: iso(ny(WED, "11:00")) },
        { id: "b", type: "question", kind: "question", at: iso(ny(WED, "10:00")) },
        { id: "c", type: "question", kind: "question", at: iso(ny(WED, "11:30")) },
      ],
      asks: [{ id: "b", type: "question", at: iso(ny(WED, "10:00")) }],
      review: [
        { id: "t", kind: "test", at: iso(ny(WED, "11:00")) },
        { id: "s", kind: "mockup", at: iso(ny(WED, "11:00")) },
      ],
    };
    const checkIn = withCheckIns(view, ny(WED, "12:00"));
    expect(view.needs.map((need) => need.when)).toEqual(["now", "checkin", "checkin"]);
    expect(view.review.every((row) => row.when === "checkin")).toBe(true);
    expect(checkIn).toMatchObject({
      next: { at: iso(ny(WED, "12:30")), time: "12:30" },
      now: 1,
      checkin: 4,
      carriedOver: 0,
      summary: "1 review, 1 sketch, 2 questions",
      minutes: 6,
      weekend: false,
    });
  });
});

describe("phone alerts with check-ins", () => {
  const plan = (state, nowMs, nowIds = [], checkinCount = 0) =>
    planCheckInAlerts(state, { nowIds, checkinCount, nowMs, planNow: planAlert });

  it("sends one check-in alert per check-in, and none when nothing waits", () => {
    const first = plan({ now: null, checkinSlot: 0 }, ny(WED, "12:30"), [], 3);
    expect(first.checkin).toEqual({ slot: ny(WED, "12:30"), time: "12:30" });
    const again = plan(first.state, ny(WED, "12:31"), [], 3);
    expect(again.checkin).toBeNull();
    const empty = plan(first.state, ny(WED, "16:00"), [], 0);
    expect(empty.checkin).toBeNull();
    // An empty check-in still counts as done: something new at 4:05 waits for 9:00.
    expect(plan(empty.state, ny(WED, "16:05"), [], 1).checkin).toBeNull();
  });

  it("alerts a new Now ask at once, between check-ins and on weekends", () => {
    const seen = plan(null, ny(SAT, "10:00"), ["x"]);
    expect(seen.now).toBe(false);
    const next = plan(seen.state, ny(SAT, "10:01"), ["x", "y"], 5);
    expect(next.now).toBe(true);
    expect(next.checkin).toBeNull();
  });
});

describe("#231: milestone check-in times and early finishes", () => {
  const CHARTER = {
    id: "c",
    number: 226,
    title: "Charter: feedback cycle",
    status: "sorted",
    details: "CHARTER (feature)\nDefaults: check-ins at 9:00 am, 12:30 pm and 4:00 pm",
    comments: [],
  };
  const milestone = (due, over = {}) => ({
    id: "m4",
    number: 231,
    title: "M4 Milestone check-ins",
    status: "agent",
    details: `Charter: #226\n${due ? `Due: ${due}\n` : ""}Done when: early finish reaches him`,
    comments: [],
    ...over,
  });
  const mergedAt = (ms) => ({
    by: "agent",
    kind: "note",
    text: "Merged into the dev branch at abc123: what changed",
    at: iso(ms),
  });
  const doc = (items) => ({ workItems: { "thread:dev": { items } } });
  const merged = (due, ms, over = {}) => [
    CHARTER,
    milestone(due, { comments: [mergedAt(ms)], ...over }),
  ];
  const plan = (state, early, nowMs) =>
    planCheckInAlerts(state, { nowIds: [], checkinCount: 0, nowMs, planNow: planAlert, early });

  it("a milestone's own times are its next check-ins, weekdays only", () => {
    const EVENING = ["09:00", "12:30", "16:00", "19:00"];
    expect(nextCheckIn(ny(WED, "16:30"), EVENING)).toEqual({
      slot: ny(WED, "19:00"),
      time: "19:00",
    });
    expect(nextCheckIn(ny(FRI, "19:30"), EVENING).slot).toBe(ny(MON, "09:00"));
  });

  it("the phone's check-ins stay 9:00, 12:30 and 4:00 for every chat", () => {
    const checkIn = withCheckIns({ needs: [], review: [] }, ny(WED, "16:30"));
    expect(checkIn.times).toEqual(["09:00", "12:30", "16:00"]);
    const at7 = plan({ now: null, checkinSlot: ny(WED, "16:00") }, [], ny(WED, "19:01"));
    expect(at7.checkin).toBeNull();
  });

  it("is early only when it merges before its planned check-in, and alerts once, at once", () => {
    // Due Thursday 12:30, merged Wednesday 1:40 pm: early.
    const items = merged(`2026-12-24 12:30`, ny(WED, "13:40"));
    const at1345 = earlyFinishes(doc(items), ny(WED, "13:45"));
    expect(at1345).toEqual([
      {
        id: "thread:dev:m4",
        threadId: "thread:dev",
        item: { number: 231, title: "M4 Milestone check-ins" },
        milestone: "M4",
        charter: { number: 226, title: "Charter: feedback cycle" },
        at: iso(ny(WED, "13:40")),
        checkIn: { at: iso(ny("24", "12:30")), time: "12:30" },
        fresh: true,
      },
    ]);
    const first = plan({ now: null, checkinSlot: ny(WED, "12:30") }, at1345, ny(WED, "13:45"));
    expect(first.early.map((finish) => finish.id)).toEqual(["thread:dev:m4"]);
    const again = plan(first.state, earlyFinishes(doc(items), ny(WED, "13:46")), ny(WED, "13:46"));
    expect(again.early).toEqual([]);
    expect(earlyFinishes(doc(items), ny(WED, "15:00"))[0].fresh).toBe(false);
    // The next check-in after the merge (4:00) clears it, before its planned one.
    expect(earlyFinishes(doc(items), ny(WED, "16:00"))).toEqual([]);
    expect(plan(again.state, [], ny(WED, "16:01")).state.early).toEqual([]);
  });

  it("a merge at 3:59 pm due at 4:00 that day is early; one past its due check-in is not", () => {
    expect(
      earlyFinishes(doc(merged("2026-12-23 16:00", ny(WED, "15:59"))), ny(WED, "15:59")),
    ).toHaveLength(1);
    // Due at 12:30 and merged at 3:59: late, so it never shows or alerts.
    expect(
      earlyFinishes(doc(merged("2026-12-23 12:30", ny(WED, "15:59"))), ny(WED, "15:59")),
    ).toEqual([]);
  });

  it("a milestone without a Due line never finishes early", () => {
    expect(earlyFinishes(doc(merged(null, ny(WED, "13:40"))), ny(WED, "13:45"))).toEqual([]);
  });

  it("a Friday merge due Monday clears at Monday 9:00, not sitting all weekend past it", () => {
    const items = merged("2026-12-28 12:30", ny(FRI, "16:30"));
    expect(earlyFinishes(doc(items), ny(SAT, "10:00"))).toHaveLength(1);
    expect(earlyFinishes(doc(items), ny(MON, "09:00"))).toEqual([]);
    // Due Monday 9:00 and merged Friday 2 pm: gone at Friday's 4:00 check-in.
    const friday = merged("2026-12-28 09:00", ny(FRI, "14:00"));
    expect(earlyFinishes(doc(friday), ny(FRI, "15:00"))).toHaveLength(1);
    expect(earlyFinishes(doc(friday), ny(SAT, "10:00"))).toEqual([]);
  });

  it("an old finish never floods the phone after a restart", () => {
    const early = earlyFinishes(
      doc(merged("2026-12-23 16:00", ny(WED, "09:30"))),
      ny(WED, "11:00"),
    );
    expect(early).toHaveLength(1);
    expect(plan(null, early, ny(WED, "11:00")).early).toEqual([]);
  });

  it("skips items on no charter", () => {
    const loose = milestone("2026-12-24 12:30", {
      details: "no charter\nDue: 2026-12-24 12:30",
      comments: [mergedAt(ny(WED, "13:40"))],
    });
    expect(earlyFinishes(doc([CHARTER, loose]), ny(WED, "13:45"))).toEqual([]);
  });
});
