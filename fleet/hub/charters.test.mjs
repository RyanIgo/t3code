import { describe, expect, it } from "vite-plus/test";

import { CHARTER_MARK as DESK_MARK } from "../skills/dev-desk/charter.mjs";
import {
  CHARTER_MARK,
  charterSpans,
  checkInTimesIn,
  checkInTimesOf,
  checkinChats,
  checkinDue,
  milestoneOf,
  planCheckin,
  plannedCheckIn,
} from "./charters.mjs";
import { hubFlags } from "./hubFlags.mjs";
import { itemsView } from "./workItems.mjs";

const DEV = "thread:dev-0001";
const HELPER = "thread:helper-0002";
const iso = (ms) => new Date(ms).toISOString();
// 12:40 in New York (EST, UTC-5).
const AT_1240 = Date.parse("2026-12-23T17:40:00.000Z");

const charter = (over = {}) => ({
  id: "c",
  number: 4,
  title: "Charter: Precon split",
  status: "sorted",
  details: `${CHARTER_MARK}\nOutcome: Precon runs on its own.`,
  comments: [],
  ...over,
});
const milestone = (number, over = {}) => ({
  id: `m${number}`,
  number,
  title: `M${number - 4} part`,
  status: "added",
  details: "Charter: #4\nwhat it delivers",
  comments: [],
  ...over,
});
const building = (at) => ({ by: "agent", kind: "note", text: "building: start", at });
const merged = (at) => ({
  by: "agent",
  kind: "note",
  text: "Merged into the dev branch at abc",
  at,
});

describe("charters on the hub", () => {
  it("uses the same mark as the desk's charters", () => {
    expect(CHARTER_MARK).toBe(DESK_MARK);
  });

  it("counts a milestone on its helpers from its first check-in to its merge, else on the chat until now", () => {
    const state = {
      items: [
        charter(),
        milestone(5, {
          helper: { thread: HELPER },
          comments: [building("2026-12-21T10:00:00Z"), merged("2026-12-23T12:00:00Z")],
        }),
        milestone(6, { comments: [building("2026-12-23T13:00:00Z")] }),
        milestone(7),
      ],
    };
    expect(charterSpans(state, DEV, 4, AT_1240)).toEqual([
      {
        number: 5,
        threads: [HELPER],
        from: Date.parse("2026-12-21T10:00:00Z"),
        to: Date.parse("2026-12-23T12:00:00Z"),
      },
      { number: 6, threads: [DEV], from: Date.parse("2026-12-23T13:00:00Z"), to: AT_1240 },
    ]);
    expect(charterSpans(state, DEV, 5, AT_1240)).toBeNull();
  });

  it("a check-in is due for an hour after 9:00, 12:30 and 4:00 New York time", () => {
    expect(checkinDue(AT_1240)?.time).toBe("12:30");
    expect(checkinDue(Date.parse("2026-12-23T14:05:00Z"))?.time).toBe("09:00");
    expect(checkinDue(Date.parse("2026-12-23T21:30:00Z"))?.time).toBe("16:00");
    expect(checkinDue(Date.parse("2026-12-23T19:00:00Z"))).toBeNull();
    expect(checkinDue(Date.parse("2026-12-23T13:00:00Z"))).toBeNull();
  });

  it("wakes the charter's chat once per check-in with its next milestone", () => {
    const doc = {
      workItems: {
        [DEV]: {
          items: [charter(), milestone(5, { status: "test" }), milestone(6), milestone(7)],
        },
      },
    };
    const options = { nowMs: AT_1240, canWake: () => true };
    expect(checkinChats(doc, options)).toEqual([DEV]);
    expect(planCheckin(doc, DEV, options, iso(AT_1240))).toBe(true);
    const [wake] = doc.workItems[DEV].phoneWakes;
    expect(wake.kind).toBe("charter-checkin");
    expect(wake.text).toContain("Charter check-in (12:30)");
    expect(wake.text).toContain("next is #6 M2 part (added)");
    // Not twice for the same check-in; again at the next one.
    expect(checkinChats(doc, options)).toEqual([]);
    expect(planCheckin(doc, DEV, options, iso(AT_1240))).toBe(false);
    const at4 = Date.parse("2026-12-23T21:05:00Z");
    expect(checkinChats(doc, { ...options, nowMs: at4 })).toEqual([DEV]);
  });

  it("leaves alone a charter waiting on Rigo, closed, or with nothing to carry on", () => {
    const due = (items, canWake = () => true) =>
      checkinChats({ workItems: { [DEV]: { items } } }, { nowMs: AT_1240, canWake });
    const open = [charter(), milestone(5)];
    expect(due(open)).toEqual([DEV]);
    expect(due(open, () => false)).toEqual([]);
    // Not yet approved: the approval question is still open.
    expect(
      due([charter({ comments: [{ kind: "question", text: "Approve?" }] }), milestone(5)]),
    ).toEqual([]);
    expect(due([charter({ status: "done" }), milestone(5)])).toEqual([]);
    expect(
      due([charter(), milestone(5, { status: "test" }), milestone(6, { status: "done" })]),
    ).toEqual([]);
    expect(due([charter({ details: "CHARTER (dropped)" }), milestone(5)])).toEqual([]);
  });
});

describe("#228: each item names its milestone and charter", () => {
  const items = [
    charter(),
    milestone(5),
    { id: "x", number: 9, title: "M2 loose", details: "Charter: #44", comments: [] },
  ];

  it("reads the charter from the details and the label from the title", () => {
    expect(milestoneOf(items[1], items)).toEqual({
      label: "M1",
      charter: { number: 4, title: "Charter: Precon split" },
    });
    expect(milestoneOf(items[0], items)).toBe(null);
    expect(milestoneOf(items[2], items)).toBe(null);
  });

  it("is in the hub's item data only with the flag on", () => {
    const state = { items };
    expect(itemsView(state, { charterShape: true }).items.map((i) => i.milestone)).toEqual([
      null,
      { label: "M1", charter: { number: 4, title: "Charter: Precon split" } },
      null,
    ]);
    expect(itemsView(state).items.every((i) => !("milestone" in i))).toBe(true);
    expect(hubFlags({ environment: "preview" }).charterShape).toBe(true);
    expect(hubFlags({ flags: { flags: {} } }).charterShape).toBe(false);
  });
});

describe("#231: check-ins follow each milestone's times", () => {
  it("reads clock times from a Check-ins line only, never guessing pm", () => {
    expect(checkInTimesIn("Charter: #4\nCheck-ins: 9:00, 12:30, 4:00 pm, 6:00, 19:00")).toEqual([
      "06:00",
      "09:00",
      "12:30",
      "16:00",
      "19:00",
    ]);
    // Rigo's note: "6:00 and 19:00" is 6 am and 7 pm.
    expect(checkInTimesIn("Check-ins: 6:00 and 19:00")).toEqual(["06:00", "19:00"]);
    expect(checkInTimesIn("Check-ins: every 2 hours, 7 pm")).toBeNull();
    expect(checkInTimesIn("Check-ins: 12:00 am, 25:00, 13:00 pm")).toEqual(["00:00"]);
    expect(checkInTimesIn("Defaults: check-ins at 9:00, 12:30 and 4:00 | tell Rigo")).toBeNull();
    expect(checkInTimesIn("Done when: lands in 2 hours")).toBeNull();
  });

  it("reads the planned check-in from the Due line, New York time", () => {
    expect(plannedCheckIn({ details: "Charter: #4\nDue: 2026-12-28 12:30" })).toEqual({
      slot: Date.parse("2026-12-28T17:30:00Z"),
      time: "12:30",
    });
    expect(plannedCheckIn({ details: "Due: 2026-12-28 4:00 pm" })?.time).toBe("16:00");
    expect(plannedCheckIn({ details: "Charter: #4" })).toBeNull();
    expect(plannedCheckIn({ details: "Due: soon" })).toBeNull();
  });

  it("a milestone's own times win over its charter's, and the charter's over the default", () => {
    const own = milestone(5, { details: "Charter: #4\nCheck-ins: 9:00, 18:00" });
    const withTimes = charter({ details: `${CHARTER_MARK}\nCheck-ins: 9:00, 16:00` });
    expect(checkInTimesOf(own, withTimes)).toEqual(["09:00", "18:00"]);
    expect(checkInTimesOf(milestone(5), withTimes)).toEqual(["09:00", "16:00"]);
    expect(checkInTimesOf(milestone(5), charter())).toEqual(["09:00", "12:30", "16:00"]);
  });

  it("wakes only that charter's chat at its milestone's evening time, and only with the flag", () => {
    // 6:05 pm New York.
    const at605 = Date.parse("2026-12-23T23:05:00Z");
    const doc = {
      workItems: {
        [DEV]: {
          items: [
            charter(),
            milestone(5, { details: "Charter: #4\nCheck-ins: 9:00, 16:00, 18:00" }),
          ],
        },
        [HELPER]: { items: [charter(), milestone(5)] },
      },
    };
    const options = { nowMs: at605, canWake: () => true };
    expect(checkinChats(doc, options)).toEqual([]);
    expect(checkinChats(doc, { ...options, ownTimes: true })).toEqual([DEV]);
    expect(planCheckin(doc, DEV, { ...options, ownTimes: true }, iso(at605))).toBe(true);
    expect(doc.workItems[DEV].phoneWakes[0].text).toContain("Charter check-in (6:00)");
    // Its times leave out 12:30, so 12:40 wakes nobody there.
    expect(checkinChats(doc, { ...options, nowMs: AT_1240, ownTimes: true })).toEqual([HELPER]);
  });
});
