// What Rigo settles in a chat closes its entry: a recorded decision, a pop-up, a deleted chat and
// a typed "approved" (hub flag askSettles).
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import {
  chatDeleted,
  popupAnswered,
  readSpoke,
  typedPress,
  typedRecorded,
  typedRefused,
} from "./chatSettles.mjs";
import { setDeployNext, setRollingSince } from "./deployPick.mjs";
import { filedForRigo, tagMaybeSettled } from "./staleAsks.mjs";
import { changeItems, emptyItems, openAsksOf, planWake } from "./workItems.mjs";

const DEV = "dev-thread-0191";
const t = (minute) => `2026-12-17T10:${String(minute).padStart(2, "0")}:00.000Z`;
const ask = {
  type: "question",
  options: ["Blue: paints it blue", "Red: paints it red"],
  rec: "Blue",
  changes: "The button's color",
};
let id = 0;
const write = (state, body, minute, { by = "agent", flags = { askSettles: true }, ...more } = {}) =>
  changeItems(state, body, {
    at: t(minute),
    by,
    id: `x${(id += 1)}`,
    actor: DEV,
    owner: DEV,
    role: by === "agent" ? "dev" : "rigo",
    hubFlags: { entryHistory: true, ...flags },
    ...more,
  });
const ok = (...args) => {
  const result = write(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const question = (text = "Which color for the save button?", item = "#1") => ({
  op: "comment",
  kind: "question",
  item,
  text,
  ...ask,
});
const approval = (item = "#1", extra = {}) => ({
  op: "block",
  kind: "approval",
  item,
  text: "Drop the old color column?",
  type: "blocking",
  options: ["Approve: removes the column", "Decline: keeps it"],
  rec: "Approve",
  changes: "The table loses a column",
  ...extra,
});
const start = () =>
  ok(ok(emptyItems(), { op: "create", title: "Button" }, 0), { op: "create", title: "Table" }, 0);
const cards = (state) => state.items[0].comments.filter((c) => c.kind === "question");
const decidedOn = (item) => item.comments.filter((c) => c.kind === "decided");

describe("items decided closes the question it answers", () => {
  const decided = (extra = {}) => ({ op: "decided", item: "#1", text: "Blue", ...extra });

  it("closes the one open question, with one Decided entry", () => {
    const result = write(ok(start(), question(), 1), decided({ source: "chat" }), 2);
    expect(cards(result.state)[0].answer).toMatchObject({ text: "Blue", via: "chat" });
    expect(decidedOn(result.state.items[0])).toHaveLength(1);
    expect(result.settles).toMatchObject({ closed: { text: expect.any(String) }, open: [] });
    expect(result.state.items[0].entryLog.at(-1).what).toBe("answered");
  });

  it("with several open and no id, records it, closes none and names them", () => {
    const two = ok(ok(start(), question(), 1), question("Round or square corners?"), 2);
    const result = write(two, decided(), 3);
    expect(openAsksOf(result.state)).toHaveLength(2);
    expect(decidedOn(result.state.items[0])).toHaveLength(1);
    expect(result.settles.closed).toBeNull();
    expect(result.settles.open.map((entry) => entry.text)).toEqual([
      "Which color for the save button?",
      "Round or square corners?",
    ]);
    const named = write(two, decided({ answers: result.settles.open[1].id }), 3);
    expect(openAsksOf(named.state).map(({ entry }) => entry.text)).toEqual([
      "Which color for the save button?",
    ]);
  });

  it("answers none when told so, and records nothing on a wrong id", () => {
    const one = ok(start(), question(), 1);
    expect(openAsksOf(write(one, decided({ answers: "none" }), 2).state)).toHaveLength(1);
    expect(write(one, decided({ answers: "zzzz" }), 2).error).toMatch(/nothing was recorded/);
  });

  it("closes a raised question, never an approval beside it or an Allow ask", () => {
    const raised = ok(start(), { ...approval(), kind: "question", text: "Keep the link?" }, 1);
    expect(openAsksOf(write(raised, decided(), 2).state)).toHaveLength(0);
    const blocked = ok(start(), approval(), 1);
    const after = write(blocked, decided({ text: "Approved" }), 2);
    expect(after.settles.closed).toBeNull();
    expect(openAsksOf(after.state)).toHaveLength(1);
    expect(write(blocked, decided({ answers: "block" }), 2).error).toBeTruthy();
    const allow = ok(start(), { op: "mode", mode: "realtime", why: "Faster", rec: "Allow" }, 1);
    expect(openAsksOf(write(allow, decided(), 2).state)).toHaveLength(1);
  });

  it("closes nothing with the flag off", () => {
    const result = write(ok(start(), question(), 1), decided(), 2, { flags: {} });
    expect(openAsksOf(result.state)).toHaveLength(1);
    expect(result.settles).toBeUndefined();
  });
});

describe("a pop-up answered in the chat", () => {
  const popup = (questions, extra = {}) => ({ id: "popup:r1", at: t(5), questions, ...extra });
  const context = { at: t(6), by: "Rigo", id: "pop" };
  const same = { question: "**Which color** for the save button", answer: "Red" };

  it("answers the one filed question with the same words, as Rigo's, waking nobody", () => {
    const before = ok(start(), question(), 1);
    const { state } = popupAnswered(before, popup([same]), context);
    expect(cards(state)[0].answer).toMatchObject({ text: "Red", by: "Rigo" });
    expect(decidedOn(state.items[0])[0].source).toMatch(/pop-up/);
    expect(state.humanVersion).toBe(before.humanVersion);
    expect(popupAnswered(state, popup([same]), context)).toBeNull();
  });

  it("closes nothing unless one filed entry matches, and tags the chat's asks instead", () => {
    const entry = { threadId: DEV, item: { id: "i" }, at: t(1) };
    const tag = (state) =>
      tagMaybeSettled([entry], new Map(), { popupAt: () => state.popupAt })[0].maybeSettled;
    const one = ok(start(), question(), 1);
    expect(tag(one)).toBe(false);
    const twice = ok(one, question(undefined, "#2"), 2);
    const other = [{ question: "Round or square corners?", answer: "Round" }];
    for (const [state, report] of [
      [twice, popup([same])],
      [one, popup(other)],
      [one, popup([same], { at: t(0) })], // filed after he answered
    ]) {
      const result = popupAnswered(state, report, context);
      expect(result.closed).toEqual([]);
      expect(openAsksOf(result.state)).toHaveLength(openAsksOf(state).length);
    }
    expect(tag(popupAnswered(twice, popup([same]), context).state)).toBe(true);
  });

  it("answers nothing from a pop-up that left out part of the entry, and never an approval", () => {
    const text = "Which color for the save button?\nRed also drops the old column.";
    const partly = popupAnswered(ok(start(), question(text), 1), popup([same]), context);
    expect(openAsksOf(partly.state)).toHaveLength(1);
    const yes = [{ question: approval().text, answer: "Approve" }];
    const raised = popupAnswered(ok(start(), approval(), 1), popup(yes), context);
    expect(openAsksOf(raised.state)).toHaveLength(1);
  });

  it("a skip is no answer, and a pop-up never runs an Allow ask or approves a release", () => {
    const one = ok(start(), question(), 1);
    const skipped = popup([{ ...same, answer: "Skip / decide later" }]);
    expect(openAsksOf(popupAnswered(one, skipped, context).state)).toHaveLength(1);
    const allow = ok(start(), { op: "mode", mode: "realtime", why: "Faster", rec: "Allow" }, 1);
    const asked = allow.chatAsks[0].text;
    const pressed = popupAnswered(allow, popup([{ question: asked, answer: "Allow" }]), context);
    expect(openAsksOf(pressed.state)).toHaveLength(1);
    expect(pressed.state.mode).toBe(allow.mode);
    const text = "Deploy the release tonight?";
    const ship = ok(start(), approval("#1", { text }), 1);
    const shipped = popupAnswered(ship, popup([{ question: text, answer: "Approve" }]), context);
    expect(openAsksOf(shipped.state)).toHaveLength(1);
  });
});

describe("a deleted chat", () => {
  it("takes its open asks off his list with a History note, and keeps the items", () => {
    const before = ok(ok(start(), question(), 1), approval("#2"), 2);
    const { state, gone } = chatDeleted(before, { at: t(3), id: "del" });
    expect(gone).toBe(2);
    expect(openAsksOf(state)).toEqual([]);
    expect(state.items).toHaveLength(2);
    for (const item of state.items)
      expect(item.comments.at(-1)).toMatchObject({
        kind: "info",
        text: expect.stringContaining("its chat was deleted"),
      });
    expect(chatDeleted(state, { at: t(4), id: "del2" })).toBeNull();
  });
});

describe("a typed press", () => {
  beforeEach(() => (setRollingSince("2026-12-17T00:00:00.000Z"), setDeployNext(true)));
  afterEach(() => (setRollingSince(null), setDeployNext(false)));
  const said = (text, extra = {}) => ({
    id: "message:m1",
    at: t(5),
    text,
    sentAs: "turn_start",
    ...extra,
  });
  /** As the hub does it: decide, make the button's own write, then record it or say why not. */
  const type = (before, text = "approved", extra) => {
    const report = said(text, extra);
    const typed = typedPress(before, report, { threadId: DEV, at: t(6) });
    if (!typed) return { state: before, seen: true };
    const how = { at: t(6), by: "Rigo", id: "typed" };
    if (!typed.press) {
      if (typed.waits) typedRefused(typed.state, report, typed.why, how);
      return { state: typed.state, why: typed.why };
    }
    const result = write(typed.state, typed.press.body, 6, { by: "Rigo", id: "typed" });
    if (result.error) return { state: typed.state, why: result.error };
    typedRecorded(result.state, report, typed.press, how);
    return { state: result.state, press: typed.press.body };
  };
  const nothing = (state, ...args) => {
    const result = type(state, ...args);
    expect(result.press).toBeUndefined();
    expect(openAsksOf(result.state)).toHaveLength(openAsksOf(state).length);
    expect(result.state.deploys ?? []).toEqual(state.deploys ?? []);
    return result.state;
  };

  describe('"approved"', () => {
    it("presses Approve on the one open approval, as his, with the message id", () => {
      const { state, press } = type(ok(start(), approval(), 1));
      expect(press).toMatchObject({ op: "block-answer", answer: "Approve" });
      expect(openAsksOf(state)).toEqual([]);
      const [entry] = decidedOn(state.items[0]);
      expect(entry.by).toBe("Rigo");
      expect(entry.text).toMatch(/Approve$/);
      expect(entry.source).toContain("typed in the chat (message message:m1)");
      expect(state.items[0].entryLog.at(-1)).toMatchObject({ by: "Rigo", what: "approved" });
      expect(state.activity.at(-1)).toMatchObject({ op: "typed-press", by: "Rigo" });
      expect(type(state).seen).toBe(true);
    });

    it("runs the one waiting Allow ask", () => {
      const allow = ok(start(), { op: "mode", mode: "realtime", why: "Faster", rec: "Allow" }, 1);
      const { state } = type(allow);
      expect(state.mode).toBe("realtime");
      expect(state.chatAsks[0]).toMatchObject({ answer: "Allow", typed: "message:m1" });
    });

    it("approves nothing with two open, and a repeat later doesn't either", () => {
      const two = ok(ok(start(), approval(), 1), approval("#2"), 2);
      const after = nothing(two);
      expect(after.phoneWakes.at(-1).text).toMatch(
        /2 approvals are open.*Point him to the button/s,
      );
      const one = ok(after, { op: "block", item: "#2", clear: true }, 7);
      expect(type(one).seen).toBe(true);
    });

    it("approves nothing filed or reworded after he typed it", () => {
      nothing(ok(start(), approval(), 5));
      const reworded = ok(
        ok(start(), approval(), 1),
        { ...approval(), op: "reask", entry: `b-${t(1)}`, text: "Drop the whole table?" },
        5,
      );
      nothing(reworded);
    });

    it("only an approval that shows on his list now", () => {
      const one = ok(start(), approval(), 1);
      const entry = { op: "snooze", item: "#1", until: "2026-12-18T10:00:00.000Z" };
      expect(type(ok(one, entry, 2, { by: "Rigo" })).why).toMatch(/isn't on his list/);
      for (const change of [{ status: "parked" }, { status: "waiting" }, { stashed: true }]) {
        const held = structuredClone(one);
        Object.assign(held.items[0], change);
        expect(nothing(held).phoneWakes.at(-1).text).toMatch(/isn't on his list/);
      }
      nothing(ok(start(), approval("#1", { type: "post-release" }), 1));
      const allow = ok(start(), { op: "mode", mode: "realtime", why: "Faster", rec: "Allow" }, 1);
      allow.chatAsks[0].snoozedUntil = t(50);
      nothing(allow);
    });

    it("nothing when another was settled after he typed, or the word came late", () => {
      const two = ok(ok(start(), approval(), 1), approval("#2"), 2);
      const id = two.items[0].id;
      const answered = ok(two, { op: "block-answer", item: id, answer: "Decline" }, 6, {
        by: "Rigo",
      });
      expect(nothing(answered).phoneWakes.at(-1).text).toMatch(/settled after he typed/);
      const withdrawn = ok(two, { op: "block", item: "#1", clear: true }, 6);
      expect(type(withdrawn).why).toMatch(/settled after he typed/);
      expect(type(ok(start(), approval(), 1), "approved", { at: t(4) }).why).toMatch(
        /over a minute/,
      );
    });

    it.each([
      { options: ["Approve: goes live tonight", "Decline: keeps it"] },
      { options: ["Approve and publish: the new page", "Decline: keeps it"] },
      { text: "Merge to main now?" },
      { why: "The launch is waiting on it" },
    ])("never one that reads like a release: %j", (extra) =>
      nothing(ok(start(), approval("#1", { rec: "Decline", ...extra }), 1)),
    );

    it("never a question, a deploy or release, or anything beside one", () => {
      nothing(ok(start(), question(), 1));
      nothing(ok(start(), approval("#1", { text: "Deploy it tonight?" }), 1));
      const one = ok(start(), approval(), 1);
      nothing({ ...one, batches: [{ id: "b1", number: 7, status: "proposed", items: [1] }] });
    });
  });

  describe('"deploy"', () => {
    /** Item `number` passed by Rigo at `minute`. */
    const pass = (state, number, minute) => {
      const asked = structuredClone(state);
      const card = { id: `t${number}`, kind: "test", by: "agent", at: t(0), text: "Look" };
      asked.items[number - 1].comments.push(card);
      const result = { op: "result", item: `#${number}`, test: card.id, outcome: "pass" };
      return ok(asked, result, minute, { by: "Rigo" });
    };
    const ready = () => pass(start(), 1, 1);

    it("makes the same press as the button, for exactly the release that was on offer", () => {
      const { state, press } = type(ready(), "Deploy.");
      const release = state.deploys[0].number;
      expect(press).toEqual({ op: "deploy-request", urgency: "now", release, items: [1] });
      const button = ok(ready(), press, 6, { by: "Rigo", id: "typed" });
      const { typed, ...deploy } = state.deploys[0];
      expect(typed).toBe("message:m1");
      expect(deploy).toEqual(button.deploys[0]);
      expect(state.batches).toEqual(button.batches);
      expect(planWake(structuredClone(state), DEV, t(7)).wake).toEqual(
        planWake(structuredClone(button), DEV, t(7)).wake,
      );
      expect(type(state, "deploy").seen).toBe(true);
      nothing(state, "deploy", { id: "message:m2", at: t(7) });
    });

    it("presses nothing when the release changed after he typed it, or he never saw it", () => {
      nothing(pass(ready(), 2, 5), "deploy");
      const { releaseOffered: _, ...unknown } = ready();
      const noted = nothing(unknown, "deploy");
      expect(noted.phoneWakes.at(-1).text).toMatch(/typing it again counts/);
      const again = said("deploy", { id: "message:m2", at: t(7) });
      expect(typedPress(noted, again, { threadId: DEV, at: t(7) }).press).toBeDefined();
      nothing(start(), "deploy");
    });

    it("presses nothing with two releases, a held deploy, or one he put away", () => {
      const older = { id: "b1", number: 1, status: "proposed", items: [2], log: [] };
      nothing({ ...ready(), batches: [older] }, "deploy");
      expect(type({ ...ready(), batches: [older] }, "deploy").why).toMatch(/2 releases/);
      const held = ok(ready(), approval("#2", { text: "Go-ahead to deploy: the migration?" }), 2);
      expect(nothing(held, "deploy").phoneWakes.at(-1).text).toMatch(/Point him to the button/);
      const one = ready();
      nothing({ ...one, nextRelease: { ...one.nextRelease, snoozedUntil: t(50) } }, "deploy");
    });

    it.each(["queued_turn", "promoted_queued_to_steer", "later", undefined])(
      "neither word counts from a message sent as %s, only from one the agent got at once",
      (sentAs) => {
        const one = ok(start(), approval(), 1);
        expect(type(one, "approved", { sentAs }).state).toBe(one);
        const release = ready();
        expect(type(release, "deploy", { sentAs }).state).toBe(release);
        expect(type(one, "approved", { sentAs: "steer" }).press).toBeDefined();
        expect(type(release, "deploy", { sentAs: "steer" }).press).toBeDefined();
      },
    );

    it('"approved" never deploys, and "deploy" never approves', () => {
      nothing(ready(), "approved");
      nothing(ok(start(), approval(), 1), "deploy");
      nothing(ready(), "should we deploy?");
      nothing(ready(), "deploy it after lunch");
    });
  });
});

describe("what a machine reports", () => {
  const now = Date.parse(t(10));
  const body = { environmentId: "e", threadId: DEV, id: "m", kind: "message", text: "approved" };

  it("takes the earlier of the two clocks, and refuses a report without its age", () => {
    expect(readSpoke({ ...body, at: t(30), ageMs: 60_000 }, now).at).toBe(t(9));
    expect(readSpoke({ ...body, at: t(3), ageMs: 1_000 }, now).at).toBe(t(3));
    expect(readSpoke({ ...body, at: t(3), ageMs: 1, sentAs: "steer" }, now).sentAs).toBe("steer");
    expect(readSpoke({ ...body, at: t(3) }, now)).toBeNull();
    expect(readSpoke({ ...body, at: t(3), ageMs: -5 }, now)).toBeNull();
  });
});

describe("the same question asked twice in one chat", () => {
  it("isn't filed again from the reply in other words", () => {
    const text = "Show closed RFIs by default on the Union County page?";
    const again = "Should the Union County page show closed RFIs by default?";
    const filed = ok(start(), question(text), 1);
    const from = { op: "ask-general", questions: [again], fromChat: true };
    expect(openAsksOf(ok(filed, from, 2))).toHaveLength(1);
    expect(openAsksOf(ok(filed, { op: "chat-asks", questions: [again] }, 2))).toHaveLength(1);
    expect(openAsksOf(ok(filed, from, 2, { flags: {} }))).toHaveLength(2);
  });

  it("tells the end-of-turn check everything filed, settled this turn included", () => {
    const state = write(ok(start(), question(), 1), { op: "decided", item: "#1", text: "Blue" }, 2);
    const filed = filedForRigo(ok(state.state, approval("#2"), 3), Date.parse(t(5)));
    expect(filed.map(({ kind, item }) => [kind, item])).toEqual([
      ["question", 1],
      ["approval", 2],
    ]);
  });
});
