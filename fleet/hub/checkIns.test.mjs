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
    details: "CHARTER (feature)\nDefaults: check-ins at 9:00, 12:30 and 4:00 | tell Rigo",
    comments: [],
  };
  const milestone = (over = {}) => ({
    id: "m4",
    number: 231,
    title: "M4 Milestone check-ins",
    status: "agent",
    details: "Charter: #226\nDone when: early finish reaches him",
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
  const EVENING = ["09:00", "12:30", "16:00", "18:00", "19:00"];

  it("a milestone's own times add evening check-ins", () => {
    expect(nextCheckIn(ny(WED, "16:30"), EVENING)).toEqual({
      slot: ny(WED, "18:00"),
      time: "18:00",
    });
    expect(checkInDue(ny(WED, "19:10"), EVENING)).toEqual({
      slot: ny(WED, "19:00"),
      time: "19:00",
    });
    // still weekdays only
    expect(nextCheckIn(ny(FRI, "19:30"), EVENING).slot).toBe(ny(MON, "09:00"));
    const checkIn = withCheckIns({ needs: [], review: [] }, ny(WED, "16:30"), null, EVENING);
    expect(checkIn.next.time).toBe("6:00");
    expect(checkIn.times).toEqual(EVENING);
  });

  it("an evening check-in alerts the phone once when something waits", () => {
    const first = planCheckInAlerts(
      { now: null, checkinSlot: ny(WED, "16:00") },
      { nowIds: [], checkinCount: 2, nowMs: ny(WED, "18:01"), planNow: planAlert, times: EVENING },
    );
    expect(first.checkin).toEqual({ slot: ny(WED, "18:00"), time: "6:00" });
    // Without the milestone's times, 6:00 is no check-in.
    const plain = planCheckInAlerts(
      { now: null, checkinSlot: ny(WED, "16:00") },
      { nowIds: [], checkinCount: 2, nowMs: ny(WED, "18:01"), planNow: planAlert },
    );
    expect(plain.checkin).toBeNull();
  });

  it("a milestone merged between check-ins shows until its check-in and alerts once, at once", () => {
    const items = [CHARTER, milestone({ status: "test", comments: [mergedAt(ny(WED, "13:40"))] })];
    const at1345 = earlyFinishes(doc(items), ny(WED, "13:45"));
    expect(at1345).toEqual([
      {
        id: "thread:dev:m4",
        threadId: "thread:dev",
        item: { number: 231, title: "M4 Milestone check-ins" },
        milestone: "M4",
        charter: { number: 226, title: "Charter: feedback cycle" },
        at: iso(ny(WED, "13:40")),
        checkIn: { at: iso(ny(WED, "16:00")), time: "4:00" },
        fresh: true,
      },
    ]);
    const plan = (state, early, nowMs) =>
      planCheckInAlerts(state, { nowIds: [], checkinCount: 0, nowMs, planNow: planAlert, early });
    const first = plan({ now: null, checkinSlot: ny(WED, "12:30") }, at1345, ny(WED, "13:45"));
    expect(first.early.map((finish) => finish.id)).toEqual(["thread:dev:m4"]);
    expect(first.state.early).toEqual(["thread:dev:m4"]);
    // Told once.
    const again = plan(first.state, earlyFinishes(doc(items), ny(WED, "13:46")), ny(WED, "13:46"));
    expect(again.early).toEqual([]);
    // Past half an hour it only shows; at 4:00 it is gone, and so is its memory.
    const later = earlyFinishes(doc(items), ny(WED, "15:00"));
    expect(later[0].fresh).toBe(false);
    expect(earlyFinishes(doc(items), ny(WED, "16:00"))).toEqual([]);
    expect(plan(again.state, [], ny(WED, "16:01")).state.early).toEqual([]);
  });

  it("an old finish never floods the phone after a restart", () => {
    const items = [CHARTER, milestone({ comments: [mergedAt(ny(WED, "09:30"))] })];
    const early = earlyFinishes(doc(items), ny(WED, "11:00"));
    expect(early).toHaveLength(1);
    const plan = planCheckInAlerts(null, {
      nowIds: [],
      checkinCount: 0,
      nowMs: ny(WED, "11:00"),
      planNow: planAlert,
      early,
    });
    expect(plan.early).toEqual([]);
  });

  it("follows the milestone's own check-in times, and skips items on no charter", () => {
    const own = milestone({
      details: "Charter: #226\nCheck-ins: 9:00, 6:00 pm",
      comments: [mergedAt(ny(WED, "13:40"))],
    });
    expect(earlyFinishes(doc([CHARTER, own]), ny(WED, "17:00"))[0].checkIn.time).toBe("6:00");
    const loose = milestone({ details: "no charter", comments: [mergedAt(ny(WED, "13:40"))] });
    expect(earlyFinishes(doc([CHARTER, loose]), ny(WED, "13:45"))).toEqual([]);
    expect(earlyFinishes(doc([CHARTER, milestone()]), ny(WED, "13:45"))).toEqual([]);
  });
});
