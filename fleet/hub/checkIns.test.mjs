import { describe, expect, it } from "vite-plus/test";

import {
  carriedOver,
  checkInDue,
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
