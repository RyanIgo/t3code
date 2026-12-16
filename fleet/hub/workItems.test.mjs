import { describe, expect, it } from "vite-plus/test";

import {
  changeItems,
  deployMessage,
  emptyItems,
  itemSummary,
  itemsView,
  markAgentRead,
  pickupSlot,
  planWake,
  wakeDue,
  resettleAll,
} from "./workItems.mjs";

let n = 0;
const ctx = (by = "rigo@example.com") => ({
  at: `2026-12-03T10:00:${String(n).padStart(2, "0")}Z`,
  by,
  id: `id${++n}`,
});
const apply = (state, body, by) => {
  const result = changeItems(state, body, ctx(by));
  if (result.error) throw new Error(result.error);
  return result;
};

// A Done item counts toward a Deploy press only when a check passed it: give it a passed card.
const withPassedCard = (state, n) => {
  const next = structuredClone(state);
  const item = next.items.find((entry) => entry.number === n);
  item.comments.push(
    { id: `t-${n}`, kind: "test", by: "agent", at: "2026-12-01T00:00:00.000Z", text: "check" },
    {
      id: `r-${n}`,
      kind: "result",
      testId: `t-${n}`,
      outcome: "pass",
      by: "Rigo",
      at: "2026-12-01T00:00:01.000Z",
    },
  );
  return next;
};

describe("work items", () => {
  it("creates an item with only a title, numbered per chat, as a bug by default", () => {
    const { state, item } = apply(emptyItems(), { op: "create", title: "  Bar covers keyboard " });
    expect(item).toMatchObject({
      number: 1,
      type: "bug",
      title: "Bar covers keyboard",
      status: "added",
      details: null,
      link: null,
      right: null,
    });
    const second = apply(state, {
      op: "create",
      type: "feature",
      title: "Share sheet",
      area: "@mobile",
    });
    expect(second.item).toMatchObject({ number: 2, type: "feature", area: "mobile" });
    expect(second.state.humanVersion).toBe(second.state.version);
  });

  it("refuses an item without a title and leaves the input untouched", () => {
    const start = emptyItems();
    expect(changeItems(start, { op: "create", title: "  " }, ctx()).error).toMatch(/title/);
    expect(start.items).toHaveLength(0);
  });

  it("keeps only real picture ids", () => {
    const { item } = apply(emptyItems(), {
      op: "create",
      title: "x",
      images: ["0123456789abcdef01234567.png", "../etc/passwd", "0123456789abcdef01234567.png"],
    });
    expect(item.images).toEqual(["0123456789abcdef01234567.png"]);
  });

  it("finds items by #number or id", () => {
    const { state } = apply(emptyItems(), { op: "create", title: "x" });
    expect(apply(state, { op: "status", item: "#1", status: "sorted" }).item.status).toBe("sorted");
  });

  it("limits what each side can post", () => {
    const { state } = apply(emptyItems(), { op: "create", title: "x" });
    expect(
      changeItems(
        state,
        {
          op: "comment",
          item: 1,
          kind: "test",
          build: "abc1234",
          preview: "http://localhost:5173/",
          text: "t",
        },
        ctx(),
      ).error,
    ).toMatch(/You can post/);
    expect(
      changeItems(state, { op: "comment", item: 1, kind: "voice", text: "t" }, ctx("agent")).error,
    ).toMatch(/Agents can post/);
    expect(
      changeItems(
        state,
        {
          op: "comment",
          item: 1,
          kind: "question",
          type: "question",
          text: "q",
          options: ["only"],
        },
        ctx("agent"),
      ).error,
    ).toMatch(/at least two choices/);
  });

  it("#130: keeps the type Rigo gives a reply; untyped stays untyped; agents can't type", () => {
    const { state } = apply(emptyItems(), { op: "create", title: "x" });
    const typed = apply(state, { op: "comment", item: 1, text: "show totals", reply: "feedback" });
    expect(typed.comment.reply).toBe("feedback");
    expect(typed.item.changes.at(-1).what).toMatch(/^feedback \(how you work/);
    const plain = apply(typed.state, { op: "comment", item: 1, text: "fyi" });
    expect(plain.comment).not.toHaveProperty("reply");
    expect(
      changeItems(plain.state, { op: "comment", item: 1, text: "t", reply: "rant" }, ctx()).error,
    ).toMatch(/reply type/);
    const agent = apply(
      plain.state,
      { op: "comment", item: 1, text: "t", reply: "feedback" },
      "agent",
    );
    expect(agent.comment).not.toHaveProperty("reply");
  });

  it("moves status with the cards: test, fail back to agent, all passed to done", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "x" });
    const t1 = apply(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Bar hides",
        pass: "no bar",
      },
      "agent",
    );
    state = t1.state;
    const t2 = apply(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Bar returns",
      },
      "agent",
    );
    state = t2.state;
    expect(state.items[0].status).toBe("test");
    expect(itemSummary(state.items[0])).toMatchObject({ tests: 2, toTest: 2, needsYou: true });

    state = apply(state, { op: "result", item: 1, test: t1.comment.id, outcome: "pass" }).state;
    state = apply(state, {
      op: "result",
      item: 1,
      test: t2.comment.id,
      outcome: "fail",
      text: "landscape",
    }).state;
    expect(state.items[0].status).toBe("agent");
    expect(itemSummary(state.items[0])).toMatchObject({ failed: 1, needsYou: false });

    state = apply(state, { op: "result", item: 1, test: t2.comment.id, outcome: "pass" }).state;
    expect(state.items[0].status).toBe("done");
  });

  it("only Rigo passes or fails a check", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "x" });
    const t = apply(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "t",
      },
      "agent",
    );
    expect(
      changeItems(
        t.state,
        { op: "result", item: 1, test: t.comment.id, outcome: "pass" },
        ctx("agent"),
      ).error,
    ).toMatch(/Only Rigo/);
  });

  it("an open question keeps a passed item waiting on Rigo until answered", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "x" });
    const t = apply(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "t",
      },
      "agent",
    );
    state = apply(t.state, { op: "result", item: 1, test: t.comment.id, outcome: "pass" }).state;
    const q = apply(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Hide in landscape?",
        options: ["Yes: go with Yes", "No: go with No"],
        rec: "Yes",
        changes: "What happens next",
      },
      "agent",
    );
    expect(q.state.items[0].status).toBe("test");
    const answered = apply(q.state, {
      op: "answer",
      item: 1,
      question: q.comment.id,
      answer: "Yes",
    });
    expect(answered.state.items[0].status).toBe("done");
    expect(answered.comment.answer).toMatchObject({ text: "Yes" });
  });

  it("agent changes don't count as unread for the agent", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "x" });
    const human = state.humanVersion;
    state = apply(state, { op: "comment", item: 1, kind: "note", text: "on it" }, "agent").state;
    expect(state.humanVersion).toBe(human);
    expect(state.version).toBeGreaterThan(human);
  });

  it("lists items with their summaries", () => {
    const { state } = apply(emptyItems(), { op: "create", title: "x" });
    expect(itemsView(state).items[0].summary).toMatchObject({ tests: 0, needsYou: false });
    expect(itemsView(undefined).items).toEqual([]);
  });

  it("records the flag an item ships behind; only Rigo approves its stage", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "x" });
    state = apply(state, { op: "flag", item: 1, name: "work-items" }, "agent").state;
    expect(state.items[0].flag).toMatchObject({ name: "work-items", approved: "dev" });
    expect(changeItems(state, { op: "flag", item: 1, stage: "me" }, ctx("agent")).error).toMatch(
      /Only Rigo/,
    );
    expect(changeItems(state, { op: "flag", item: 1, name: "Bad Name" }, ctx()).error).toMatch(
      /lowercase/,
    );
    state = apply(state, { op: "flag", item: 1, stage: "everyone" }).state;
    expect(state.items[0].flag.approved).toBe("everyone");
  });

  it("stashing unpins an item and takes its release back to Dev", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "x" });
    state = apply(state, { op: "flag", item: 1, name: "x-flag", stage: "me" }).state;
    state = apply(state, { op: "pin", item: 1 }).state;
    expect(state.items[0].pinned).toBe(true);
    state = apply(state, { op: "stash", item: 1 }).state;
    expect(state.items[0]).toMatchObject({ stashed: true, pinned: false });
    expect(state.items[0].flag.approved).toBe("dev");
    expect(changeItems(state, { op: "flag", item: 1, stage: "me" }, ctx()).error).toMatch(
      /Unstash/,
    );
    state = apply(state, { op: "stash", item: 1, on: false }).state;
    expect(state.items[0].stashed).toBe(false);
  });

  it("keeps Rigo's changes per item until the agent reads them", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "Header" });
    state = apply(state, {
      op: "comment",
      item: 1,
      kind: "note",
      text: "Too tall\nsee shot",
    }).state;
    state = apply(state, { op: "comment", item: 1, kind: "note", text: "Done" }, "agent").state;
    expect(itemsView(state).items[0].unread).toEqual(["new item", "note: Too tall / see shot"]);
    state = { ...state, agentSeen: state.version };
    expect(itemsView(state).items[0].unread).toEqual([]);
    state = apply(state, { op: "pin", item: 1 }).state;
    expect(itemsView(state).items[0].unread).toEqual(["pinned"]);
    expect(state.items[0].changes).toHaveLength(1);
  });

  it("says which check failed and why", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "Header" });
    const test = apply(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Header fits",
      },
      "agent",
    );
    state = { ...test.state, agentSeen: test.state.version };
    state = apply(state, {
      op: "result",
      item: 1,
      test: test.comment.id,
      outcome: "fail",
      text: "still overlaps",
    }).state;
    expect(itemsView(state).items[0].unread).toEqual(['failed "Header fits": still overlaps']);
  });

  it("#69: every item ships behind its flag by default; only Rigo switches the flag or the mode", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "A", type: "feature" });
    state = apply(state, { op: "create", title: "B", type: "bug" }).state;
    expect(itemsView(state).items.map((item) => item.flagged)).toEqual([true, true]);
    state = apply(state, { op: "flag", item: 2, flagged: false }).state;
    expect(itemsView(state).items[1].flagged).toBe(false);
    state = apply(state, { op: "flag", item: 2, flagged: true }).state;
    expect(itemsView(state).items[1].flagged).toBe(true);
    expect(changeItems(state, { op: "flag", item: 2, flagged: false }, ctx("agent")).error).toMatch(
      /Only Rigo/,
    );
    expect(itemsView(state).mode).toBe("handson");
    state = apply(state, { op: "mode", mode: "later" }).state;
    expect(itemsView(state).mode).toBe("later");
    expect(itemsView({ ...state, mode: "async" }).mode).toBe("realtime");
    expect(changeItems(state, { op: "mode", mode: "realtime" }, ctx("agent")).error).toMatch(
      /Only Rigo/,
    );
  });

  it("#69: the agent names an item that can't sit behind a flag, and a reverted merge", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "Add jobs column" });
    expect(changeItems(state, { op: "flag", item: 1, none: "  " }, ctx("agent")).error).toMatch(
      /Say why/,
    );
    state = apply(state, { op: "flag", item: 1, none: "schema change" }, "agent").state;
    expect(itemsView(state).items[0].unflaggable).toMatchObject({ reason: "schema change" });
    state = apply(state, { op: "flag", item: 1, reverted: true }, "agent").state;
    expect(itemsView(state).items[0].reverted).toBeTruthy();
    state = apply(state, { op: "flag", item: 1, reverted: false }, "agent").state;
    state = apply(state, { op: "flag", item: 1, none: null }, "agent").state;
    expect(itemsView(state).items[0]).not.toHaveProperty("unflaggable");
    expect(itemsView(state).items[0]).not.toHaveProperty("reverted");
  });

  it("#69: the deploy prompt names the release branch, not the dev branch", () => {
    const state = {
      items: [{ number: 1, title: "A" }],
      batches: [{ id: "b1", number: 3, items: [1] }],
    };
    const text = deployMessage(state, { items: [1], requestBatch: "b1", urgency: "free" });
    expect(text).toContain("from its release branch");
    expect(text).toContain("items release cut 3");
    expect(text).toContain("so the dev branch keeps taking merges");
    expect(text).toContain("items release cleanup 3");
    expect(text).not.toContain("the dev branch at one commit.");
  });

  it("Later keeps feedback saved until Rigo hands it over, one item or all", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "A" });
    state = apply(state, { op: "create", title: "B" }).state;
    markAgentRead(state);
    state = apply(state, { op: "mode", mode: "later" }).state;
    state = apply(state, { op: "comment", item: 1, kind: "note", text: "one" }).state;
    state = apply(state, { op: "comment", item: 2, kind: "note", text: "two" }).state;
    markAgentRead(state);
    expect(itemsView(state).items.map((item) => item.unread)).toEqual([
      ["note: one"],
      ["note: two"],
    ]);
    const handed = apply(state, { op: "handover", item: 1 });
    expect(handed.handed).toEqual([1]);
    state = handed.state;
    markAgentRead(state);
    expect(itemsView(state).items.map((item) => item.unread)).toEqual([[], ["note: two"]]);
    const all = apply(state, { op: "handover" });
    expect(all.handed).toEqual([2]);
    expect(itemsView(all.state).lastPickupAt).not.toBeNull();
    markAgentRead(all.state);
    expect(itemsView(all.state).items.map((item) => item.unread)).toEqual([[], []]);
  });

  it("sets the daily Later pickup time; only Rigo", () => {
    let state = emptyItems();
    expect(itemsView(state).laterTime).toBe("19:00");
    state = apply(state, { op: "later", time: "21:30" }).state;
    expect(itemsView(state).laterTime).toBe("21:30");
    expect(changeItems(state, { op: "later", time: "7pm" }, ctx()).error).toMatch(/HH:MM/);
    expect(changeItems(state, { op: "handover" }, ctx("agent")).error).toMatch(/Only Rigo/);
  });

  it("tracks where the agent is: picked up, its progress stage, and Rigo's read of its replies", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "A" });
    state = apply(state, { op: "flag", item: 1, flagged: false }).state;
    state = apply(state, { op: "flag", item: 1, flagged: true }).state;
    expect(itemsView(state).items[0].unread).toEqual([
      "new item",
      "flag on: build it behind its release flag",
    ]);
    expect(state.items[0].lastHumanAt).toBeTruthy();
    markAgentRead(state, "2026-12-04T15:00:00Z");
    expect(state.items[0].pickedUpAt).toBe("2026-12-04T15:00:00Z");
    state = apply(
      state,
      { op: "progress", item: 1, stage: "helper", text: "Handed to a helper" },
      "agent",
    ).state;
    expect(itemsView(state).items[0]).toMatchObject({
      status: "agent",
      progress: { stage: "helper", text: "Handed to a helper" },
    });
    expect(itemsView(state).items[0].unread).toEqual([]);
    expect(changeItems(state, { op: "progress", item: 1, stage: "helper" }, ctx()).error).toMatch(
      /agent/,
    );
    state = apply(state, { op: "seen", item: 1 }).state;
    expect(state.items[0].rigoSeenAt).toBeTruthy();
  });

  it("raises a block to Rigo until he answers on the item", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "A" });
    state = apply(
      state,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "approval",
        text: "Drop the old column?",
        options: ["One: go with one", "Two: go with two"],
        rec: "One",
        changes: "What happens next",
      },
      "agent",
    ).state;
    expect(itemsView(state).items[0].summary).toMatchObject({
      blocked: "approval",
      needsYou: true,
    });
    state = apply(state, { op: "comment", item: 1, kind: "note", text: "Yes, drop it" }).state;
    expect(itemsView(state).items[0].summary).toMatchObject({ blocked: null, needsYou: false });
    expect(
      changeItems(
        state,
        { op: "block", type: "blocking", item: 1, kind: "stuck", text: "x" },
        ctx(),
      ).error,
    ).toMatch(/agent/);
    state = apply(state, { op: "block", type: "blocking", item: 1, clear: true }, "agent").state;
    expect(state.items[0].blocked).toBeUndefined();
  });

  it("the agent replaces or withdraws a check until Rigo has tested it", () => {
    let { state } = apply(emptyItems(), { op: "create", title: "A" });
    const old = apply(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Open http://box.ts.net:8447/x",
        pass: "Loads",
      },
      "agent",
    );
    const kept = apply(
      old.state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Second",
      },
      "agent",
    );
    state = kept.state;
    expect(itemSummary(state.items[0]).toTest).toBe(2);
    const replaced = apply(
      state,
      {
        op: "replace-test",
        item: 1,
        test: old.comment.id.slice(0, 5),
        text: "Open http://localhost:5293/x",
      },
      "agent",
    );
    state = replaced.state;
    const card = state.items[0].comments.find((c) => c.id === old.comment.id);
    expect(card).toMatchObject({ text: "Open http://localhost:5293/x", pass: "Loads" });
    expect(card.history).toEqual([
      {
        at: old.comment.at,
        text: "Open http://box.ts.net:8447/x",
        pass: "Loads",
        build: "abc1234",
        preview: "http://localhost:5173/",
      },
    ]);
    state = apply(
      state,
      { op: "withdraw-test", item: 1, test: old.comment.id, reason: "Duplicate" },
      "agent",
    ).state;
    expect(itemSummary(state.items[0]).toTest).toBe(1);
    expect(
      changeItems(state, { op: "result", item: 1, test: old.comment.id, outcome: "pass" }, ctx())
        .error,
    ).toMatch(/withdrawn/);
    state = apply(state, { op: "result", item: 1, test: kept.comment.id, outcome: "pass" }).state;
    expect(state.items[0].status).toBe("done");
    expect(
      changeItems(state, { op: "withdraw-test", item: 1, test: kept.comment.id }, ctx("agent"))
        .error,
    ).toMatch(/already tested/);
    expect(
      changeItems(state, { op: "withdraw-test", item: 1, test: kept.comment.id }, ctx()).error,
    ).toMatch(/Only the agent/);
  });

  it("Back to agent parks Rigo's untested checks until the agent posts new ones", () => {
    let minute = 0;
    const step = (current, body, by = "Rigo") => {
      minute += 1;
      const at = `2099-01-01T00:${String(minute).padStart(2, "0")}:00.000Z`;
      return changeItems(current, body, { at, by, id: `hb${minute}` });
    };
    let { state } = step(emptyItems(), { op: "create", title: "A" });
    const failed = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "One",
      },
      "agent",
    );
    const untested = step(
      failed.state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Two",
      },
      "agent",
    );
    state = step(untested.state, {
      op: "result",
      item: 1,
      test: failed.comment.id,
      outcome: "fail",
    }).state;
    expect(state.items[0].status).toBe("agent");
    expect(itemSummary(state.items[0]).needsYou).toBe(true);
    const back = step(state, { op: "handback", item: 1 });
    state = back.state;
    expect(itemSummary(state.items[0])).toMatchObject({ toTest: 0, needsYou: false });
    expect(state.items[0].status).toBe("agent");
    expect(state.items[0].changes.at(-1).what).toMatch(/back to you/);
    const fresh = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Three",
      },
      "agent",
    );
    expect(fresh.state.items[0].status).toBe("test");
    expect(itemSummary(fresh.state.items[0])).toMatchObject({ toTest: 1, needsYou: true });
    expect(step(state, { op: "handback", item: 1 }, "agent").error).toMatch(/Only Rigo/);
  });

  it("closes an item once its newest checks pass, past old fails and parked checks", () => {
    const at = (time) => `2026-12-08T${time}.000Z`;
    let n = 0;
    const step = (state, body, time, by = "Rigo") => {
      const result = changeItems(state, body, { at: at(time), by, id: `p${(n += 1)}` });
      if (result.error) throw new Error(result.error);
      return result;
    };
    let state = step(undefined, { op: "create", type: "bug", title: "Reopen" }, "10:00:00").state;
    const first = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Reopen works",
      },
      "10:01:00",
      "agent",
    );
    state = step(
      first.state,
      { op: "result", item: 1, test: first.comment.id, outcome: "fail" },
      "10:02:00",
    ).state;
    expect(state.items[0].status).toBe("agent");
    // A check Rigo never ran, then he hands the item back: it's parked.
    state = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Old check",
      },
      "10:03:00",
      "agent",
    ).state;
    state = step(state, { op: "handback", item: 1 }, "10:04:00").state;
    // The fix: a new check, which he passes.
    const fixed = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Reopen works now",
      },
      "10:05:00",
      "agent",
    );
    state = step(
      fixed.state,
      { op: "result", item: 1, test: fixed.comment.id, outcome: "pass" },
      "10:06:00",
    ).state;
    expect(state.items[0].status).toBe("done");
  });

  it("still sends an item back when the newest check fails", () => {
    const at = (time) => `2026-12-08T${time}.000Z`;
    let n = 0;
    const step = (state, body, time, by = "Rigo") => {
      const result = changeItems(state, body, { at: at(time), by, id: `q${(n += 1)}` });
      if (result.error) throw new Error(result.error);
      return result;
    };
    let state = step(undefined, { op: "create", type: "bug", title: "X" }, "11:00:00").state;
    const a = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "A",
      },
      "11:01:00",
      "agent",
    );
    state = step(
      a.state,
      { op: "result", item: 1, test: a.comment.id, outcome: "pass" },
      "11:02:00",
    ).state;
    const b = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "B",
      },
      "11:03:00",
      "agent",
    );
    state = step(
      b.state,
      { op: "result", item: 1, test: b.comment.id, outcome: "fail" },
      "11:04:00",
    ).state;
    expect(state.items[0].status).toBe("agent");
  });

  it("wakes the agent for unread changes saved before the hub kept their time", () => {
    const state = {
      mode: "realtime",
      humanVersion: 24,
      agentSeen: 0,
      toldVersion: null,
      lastHumanAt: null,
      items: [],
    };
    expect(wakeDue(state, Date.parse("2026-12-08T12:00:00.000Z"))).toBe("changes");
  });

  it("resettles open items to the current status rule", () => {
    const item = {
      number: 1,
      status: "agent",
      comments: [
        { kind: "test", id: "t1", at: "2026-12-08T10:01:00.000Z", text: "A" },
        { kind: "result", testId: "t1", outcome: "pass", at: "2026-12-08T10:02:00.000Z" },
      ],
    };
    expect(resettleAll({ chat: { items: [item] } })).toBe(1);
    expect(item.status).toBe("done");
  });

  describe("the hub wakes the agent", () => {
    const at = (time) => `2026-12-04T${time}.000Z`;
    const step = (state, body, time, by = "Rigo") => {
      const result = changeItems(state, body, { at: at(time), by, id: `w${time}` });
      if (result.error) throw new Error(result.error);
      return result.state;
    };

    it("wakes once Rigo's changes sit still for 10 seconds, once per change", () => {
      let state = step(emptyItems(), { op: "mode", mode: "realtime" }, "15:00:00");
      state = step(state, { op: "create", title: "Fix header" }, "15:00:01");
      expect(wakeDue(state, Date.parse(at("15:00:05")))).toBeNull();
      expect(wakeDue(state, Date.parse(at("15:00:12")))).toBe("changes");
      state = planWake(state, "t1", at("15:00:12"));
      expect(state.wake).toMatchObject({ id: `fleet-wake:t1:${state.humanVersion}` });
      expect(state.wake.text).toContain("- #1 Fix header: new item");
      expect(state.wake.text).toContain("Realtime:");
      expect(wakeDue(state, Date.parse(at("15:01:00")))).toBeNull();
    });

    it("tells each change once, even when the agent acted without re-reading (f8e2d365)", () => {
      let state = step(emptyItems(), { op: "mode", mode: "realtime" }, "15:00:00");
      state = step(state, { op: "create", title: "Header" }, "15:00:01");
      state = step(state, { op: "status", item: 1, status: "done" }, "15:00:02");
      state = planWake(state, "t1", at("15:00:15"));
      expect(state.wake.text).toContain("#1 Header: new item; moved to done");
      delete state.wake; // collected and acked by the machine
      // The agent answers on the item from the message alone; it never runs `items show`.
      state = step(state, { op: "comment", item: 1, text: "Shipped" }, "15:01:00", "agent");
      state = step(state, { op: "create", title: "Footer" }, "15:02:00");
      state = planWake(state, "t1", at("15:02:15"));
      expect(state.wake.text).toContain("#2 Footer: new item");
      expect(state.wake.text).not.toContain("Header");
      // Reading the list still shows everything unread.
      expect(itemsView(state).items[0].unread).toEqual(["new item", "moved to done"]);
    });

    it("drops a change wake the agent already read before its machine collected it", () => {
      let state = step(emptyItems(), { op: "mode", mode: "realtime" }, "15:00:00");
      state = step(state, { op: "create", title: "Header" }, "15:00:01");
      state = planWake(state, "t1", at("15:00:15"));
      expect(state.wake).toBeDefined();
      markAgentRead(state, at("15:00:16"));
      expect(state.wake).toBeUndefined();
    });

    it("a wake not collected yet waits beside the next one, until the agent reads the list", () => {
      let state = step(emptyItems(), { op: "mode", mode: "realtime" }, "15:00:00");
      state = step(state, { op: "create", title: "Header" }, "15:00:01");
      state = planWake(state, "t1", at("15:00:15"));
      state = step(state, { op: "create", title: "Footer" }, "15:01:00");
      state = planWake(state, "t1", at("15:01:15"));
      expect(state.phoneWakes.map((wake) => wake.text).join()).toContain("#1 Header");
      expect(state.wake.text).toContain("#2 Footer");
      markAgentRead(state, at("15:01:16"));
      expect(state.wake).toBeUndefined();
      expect(state.phoneWakes).toEqual([]);
    });

    it("only a change wake waits: a cancelled deploy or a reminder is replaced, and no message is lost", () => {
      let state = step(emptyItems(), { op: "mode", mode: "realtime" }, "15:00:00");
      const full = Array.from({ length: 20 }, (_, index) => ({
        id: `p${index}`,
        at: at("15:00:00"),
      }));
      state.phoneWakes = full;
      state.wake = { id: "deploy", text: "Rigo pressed Deploy now", at: at("15:00:00") };
      state = step(state, { op: "create", title: "Header" }, "15:00:01");
      state = planWake(state, "t1", at("15:00:15"));
      expect(state.phoneWakes).toEqual(full);
      state = step(state, { op: "create", title: "Footer" }, "15:01:00");
      state = planWake(state, "t1", at("15:01:15"));
      expect(state.phoneWakes.map((wake) => wake.id)).toEqual([
        ...full.map((wake) => wake.id),
        expect.stringContaining("fleet-wake:t1:"),
      ]);
      markAgentRead(state, at("15:01:16"));
      expect(state.phoneWakes).toEqual(full);
    });

    it("doesn't wake when a window already told the agent", () => {
      let state = step(emptyItems(), { op: "create", title: "A" }, "15:00:00");
      state = step(state, { op: "told", version: state.humanVersion }, "15:00:02");
      expect(wakeDue(state, Date.parse(at("15:05:00")))).toBeNull();
    });

    it("wakes in Later for feedback handed over at once, as the phone does (#50)", () => {
      let state = step(emptyItems(), { op: "mode", mode: "later" }, "15:00:00");
      state = step(state, { op: "create", title: "Saved one" }, "15:00:01");
      state = step(state, { op: "create", title: "From the phone" }, "15:00:02");
      state = step(state, { op: "comment", item: 2, kind: "note", text: "Too wide" }, "15:00:03");
      expect(wakeDue(state, Date.parse(at("15:00:20")))).toBeNull();
      state = step(state, { op: "handover", item: 2 }, "15:00:04");
      expect(wakeDue(state, Date.parse(at("15:00:20")))).toBe("changes");
    });

    it("runs Later's pickup at Rigo's time in his zone, handing over what was saved", () => {
      let state = step(emptyItems(), { op: "mode", mode: "later" }, "15:00:00");
      state = step(state, { op: "later", time: "19:00", zone: "America/New_York" }, "15:00:01");
      state = step(state, { op: "create", title: "Saved one" }, "15:00:02");
      // 19:00 in New York on Dec 4 is 00:00 UTC on Dec 5.
      expect(pickupSlot("19:00", "America/New_York", Date.parse(at("15:00:00")))).toBe(
        Date.parse("2026-12-05T00:00:00.000Z"),
      );
      expect(wakeDue(state, Date.parse(at("23:59:00")))).toBeNull();
      const woken = planWake(state, "t2", "2026-12-05T00:00:30.000Z");
      expect(woken.lastPickupAt).toBe("2026-12-05T00:00:30.000Z");
      expect(woken.items[0].handedAt).toBe("2026-12-05T00:00:30.000Z");
      expect(woken.wake.text).toContain("Later:");
      expect(wakeDue(woken, Date.parse("2026-12-05T00:05:00.000Z"))).toBeNull();
    });

    it("refuses a made-up time zone", () => {
      const result = changeItems(
        emptyItems(),
        { op: "later", time: "19:00", zone: "Mars/Olympus" },
        { at: at("15:00:00"), by: "Rigo", id: "z" },
      );
      expect(result.error).toMatch(/time zone/);
    });
  });

  describe("deploys", () => {
    const at = (time) => `2026-12-04T${time}.000Z`;
    const step = (state, body, time, by = "Rigo") => {
      const result = changeItems(state, body, { at: at(time), by, id: `d${time}` });
      if (result.error) throw new Error(result.error);
      return result;
    };

    it("Rigo asks, the agent is woken (steering when expedited), reports steps, and items ship", () => {
      let { state } = step(emptyItems(), { op: "create", title: "Header" }, "20:00:00");
      state = withPassedCard(
        step(state, { op: "status", item: 1, status: "done" }, "20:00:01").state,
        1,
      );
      const asked = step(state, { op: "deploy-request", urgency: "wait" }, "20:00:02");
      state = asked.state;
      expect(asked.message).toContain("Deploy when free");
      expect(asked.message).toContain("#1 Header");
      expect(wakeDue(state, Date.parse(at("20:00:02")))).toBe("deploy");
      expect(changeItems(state, { op: "deploy-request", urgency: "wait" }, ctx()).error).toMatch(
        /already/,
      );
      state = step(state, { op: "deploy-request", urgency: "now" }, "20:00:03").state;
      state = planWake(state, "t1", at("20:00:04"));
      expect(state.wake).toMatchObject({ mode: "steer" });
      expect(state.wake.text).toContain("Deploy now");
      expect(wakeDue(state, Date.parse(at("20:01:00")))).toBeNull();
      state = step(state, { op: "deploy-start" }, "20:01:00", "agent").state;
      state = step(state, { op: "deploy-step", text: "hub deployed" }, "20:02:00", "agent").state;
      state = step(
        state,
        { op: "deploy-done", text: "Header fix live", prs: ["https://github.com/x/y/pull/1"] },
        "20:03:00",
        "agent",
      ).state;
      const view = itemsView(state);
      expect(view.deploys[0]).toMatchObject({
        status: "done",
        urgency: "now",
        items: [1],
        steps: [{ at: at("20:02:00"), text: "hub deployed" }],
        prs: ["https://github.com/x/y/pull/1"],
      });
      expect(view.items[0].deployedAt).toBe(at("20:03:00"));
    });

    // #65: the agent deploys on its own only under a release batch Rigo approved.
    const approved = (state, time) => {
      const proposed = step(
        state,
        { op: "release-propose", items: [1], summary: "A" },
        time,
        "agent",
      ).state;
      return step(proposed, { op: "release-approve", batch: 1 }, time).state;
    };

    it("only Rigo asks or cancels; only the agent reports; a deploy the agent starts itself is recorded", () => {
      let { state } = step(emptyItems(), { op: "create", title: "A" }, "21:00:00");
      expect(changeItems(state, { op: "deploy-start" }, ctx("agent")).error).toMatch(
        /No approved release batch/,
      );
      state = approved(state, "21:00:00");
      expect(
        changeItems(state, { op: "deploy-request", urgency: "now" }, ctx("agent")).error,
      ).toMatch(/Only Rigo/);
      expect(changeItems(state, { op: "deploy-step", text: "x" }, ctx("agent")).error).toMatch(
        /No deploy/,
      );
      expect(changeItems(state, { op: "deploy-start" }, ctx()).error).toMatch(/agent reports/);
      const started = step(
        state,
        { op: "deploy-start", text: "pushing" },
        "21:00:01",
        "agent",
      ).state;
      expect(itemsView(started).deploys[0]).toMatchObject({
        status: "running",
        requestedBy: "chat",
      });
      expect(wakeDue(started, Date.parse(at("21:00:30")))).not.toBe("deploy");
    });

    it("a critical deploy waits for Rigo's go-ahead on his phone; a failed one rolls back (#3)", () => {
      let { state } = step(emptyItems(), { op: "create", title: "Migrate jobs" }, "22:00:00");
      state = approved(state, "22:00:00");
      state = step(state, { op: "deploy-start" }, "22:00:01", "agent").state;
      expect(
        changeItems(state, { op: "deploy-wait", text: "adds a migration", item: 9 }, ctx("agent"))
          .error,
      ).toMatch(/Name the item/);
      expect(changeItems(state, { op: "deploy-wait", item: 1 }, ctx("agent")).error).toMatch(/why/);
      state = step(
        state,
        { op: "deploy-wait", text: "adds a database migration", item: 1 },
        "22:00:02",
        "agent",
      ).state;
      let view = itemsView(state);
      expect(view.deploys[0]).toMatchObject({
        status: "running",
        waitingFor: { text: "adds a database migration", item: 1 },
      });
      expect(view.deploys[0].steps.at(-1).text).toBe(
        "Waiting for Rigo's go-ahead: adds a database migration",
      );
      expect(view.items[0].blocked).toMatchObject({
        kind: "approval",
        where: "phone",
        text: "Go-ahead to deploy: adds a database migration",
      });
      state = step(
        state,
        { op: "deploy-step", text: "go-ahead given; merged" },
        "22:05:00",
        "agent",
      ).state;
      expect(itemsView(state).deploys[0].waitingFor).toBeUndefined();
      expect(changeItems(state, { op: "deploy-rollback" }, ctx("agent")).error).toMatch(/Say what/);
      state = step(
        state,
        { op: "deploy-rollback", text: "health check failed; back on v41" },
        "22:10:00",
        "agent",
      ).state;
      view = itemsView(state);
      expect(view.deploys[0]).toMatchObject({
        status: "failed",
        rolledBack: true,
        summary: "rolled back to the last good release: health check failed; back on v41",
      });
      expect(view.items[0].deployedAt).toBeUndefined();
      expect(changeItems(state, { op: "deploy-step", text: "x" }, ctx("agent")).error).toMatch(
        /No deploy/,
      );
      // The failed deploy hands its batch back for a retry.
      expect(itemsView(state).batches[0]).toMatchObject({ status: "approved", deploy: null });
    });
  });

  describe("release batches (#65)", () => {
    const at = (time) => `2026-12-10T${time}.000Z`;
    const step = (state, body, time, by = "Rigo", threadId = "chat-1") => {
      const result = changeItems(state, body, {
        at: at(time),
        by,
        id: `b${time}`,
        actor: threadId,
      });
      if (result.error) throw new Error(result.error);
      return result.state;
    };
    const twoItems = () => {
      let state = step(emptyItems(), { op: "create", title: "Header" }, "09:00:00");
      state = step(state, { op: "create", title: "Footer" }, "09:00:01");
      return withPassedCard(step(state, { op: "status", item: 1, status: "done" }, "09:00:02"), 1);
    };

    it("propose, approve, deploy, done: each step logged with who and when; the batch is used once", () => {
      let state = twoItems();
      state = step(
        state,
        { op: "release-propose", items: ["#1", "2"], summary: "Header and footer" },
        "10:00:00",
        "agent",
      );
      let [batch] = itemsView(state).batches;
      expect(batch).toMatchObject({
        number: 1,
        status: "proposed",
        items: [1, 2],
        notPassed: [2],
        proposedBy: "chat-1",
      });
      expect(changeItems(state, { op: "deploy-start" }, ctx("agent")).error).toMatch(
        /No approved release batch/,
      );
      expect(changeItems(state, { op: "release-approve", batch: 1 }, ctx("agent")).error).toMatch(
        /Only Rigo/,
      );
      state = step(state, { op: "release-approve", batch: 1 }, "10:05:00");
      state = step(state, { op: "deploy-start" }, "10:06:00", "agent");
      [batch] = itemsView(state).batches;
      expect(itemsView(state).deploys[0].batch).toBe(batch.id);
      state = step(state, { op: "deploy-done", text: "live" }, "10:09:00", "agent");
      [batch] = itemsView(state).batches;
      expect(batch.status).toBe("used");
      expect(batch.log.map((entry) => [entry.by, entry.what, entry.at])).toEqual([
        ["chat-1", "proposed", at("10:00:00")],
        ["rigo", "approved", at("10:05:00")],
        ["chat-1", "deploy #1 started", at("10:06:00")],
        ["chat-1", "deploy #1 done", at("10:09:00")],
      ]);
      expect(changeItems(state, { op: "deploy-start" }, ctx("agent")).error).toMatch(
        /No approved release batch/,
      );
    });

    it("a declined batch can't deploy; a new proposal replaces one still waiting; withdraw works", () => {
      let state = twoItems();
      state = step(state, { op: "release-propose", items: [1], summary: "A" }, "11:00:00", "agent");
      state = step(
        state,
        { op: "release-propose", items: [1, 2], summary: "B" },
        "11:01:00",
        "agent",
      );
      expect(itemsView(state).batches.map((b) => b.status)).toEqual(["withdrawn", "proposed"]);
      state = step(
        state,
        { op: "release-decline", batch: 2, reason: "footer not ready" },
        "11:02:00",
      );
      expect(itemsView(state).batches[1]).toMatchObject({
        status: "declined",
        reason: "footer not ready",
      });
      expect(changeItems(state, { op: "deploy-start" }, ctx("agent")).error).toMatch(/No approved/);
      expect(changeItems(state, { op: "release-approve", batch: 2 }, ctx()).error).toMatch(
        /declined/,
      );
      expect(
        changeItems(state, { op: "release-propose", items: [7], summary: "x" }, ctx("agent")).error,
      ).toMatch(/No work item #7/);
      expect(
        changeItems(state, { op: "release-propose", items: [1], summary: "x" }, ctx()).error,
      ).toMatch(/dev thread proposes/);
      state = step(state, { op: "release-propose", items: [1], summary: "C" }, "11:03:00", "agent");
      state = step(state, { op: "release-withdraw", batch: 3 }, "11:04:00", "agent");
      expect(itemsView(state).batches[2].status).toBe("withdrawn");
    });

    it("Rigo's Deploy press is his approval; cancelling it withdraws that batch", () => {
      let state = twoItems();
      state = step(state, { op: "deploy-request", urgency: "wait" }, "12:00:00");
      expect(itemsView(state).batches[0]).toMatchObject({
        status: "approved",
        decidedBy: "rigo",
        items: [1],
      });
      state = step(state, { op: "deploy-cancel" }, "12:01:00");
      expect(itemsView(state).batches[0].status).toBe("withdrawn");
      expect(changeItems(state, { op: "deploy-start" }, ctx("agent")).error).toMatch(/No approved/);
      state = step(state, { op: "deploy-request", urgency: "now" }, "12:02:00");
      state = step(state, { op: "deploy-start" }, "12:03:00", "agent");
      expect(itemsView(state).deploys.at(-1).batch).toBe(itemsView(state).batches[1].id);
    });
  });

  describe("contract gates (#68)", () => {
    const at = (time) => `2026-12-10T${time}.000Z`;
    const step = (state, body, time, by = "Rigo", extra = {}) => {
      const result = changeItems(state, body, {
        at: at(time),
        by,
        id: `g${time}`,
        actor: "dev-thread-1",
        owner: "dev-thread-1",
        ...extra,
      });
      if (result.error) throw new Error(result.error);
      return result.state;
    };
    const error = (state, body, by = "agent", extra = {}) =>
      changeItems(state, body, {
        at: at("23:00:00"),
        by,
        id: "x",
        actor: "dev-thread-1",
        owner: "dev-thread-1",
        ...extra,
      }).error;
    // #1 and #3 passed, #2 open, #4 closed as Won't do.
    const fourItems = () => {
      let state = emptyItems();
      for (const title of ["Header", "Footer", "Sidebar", "Menu"])
        state = step(state, { op: "create", title }, "09:00:00");
      state = withPassedCard(step(state, { op: "status", item: 1, status: "done" }, "09:00:01"), 1);
      state = withPassedCard(step(state, { op: "status", item: 3, status: "done" }, "09:00:02"), 3);
      return step(
        state,
        { op: "status", item: 4, status: "done", outcome: "wontdo", reason: "dropped" },
        "09:00:03",
      );
    };

    it("G6: pressing Deploy approves the dev thread's proposed batch and nothing else", () => {
      let state = step(
        fourItems(),
        { op: "release-propose", items: [1], summary: "Header" },
        "10:00:00",
        "agent",
      );
      const asked = changeItems(
        state,
        { op: "deploy-request", urgency: "wait" },
        { at: at("10:01:00"), by: "Rigo", id: "r1" },
      );
      state = asked.state;
      const view = itemsView(state);
      expect(view.batches).toHaveLength(1);
      expect(view.batches[0]).toMatchObject({ status: "approved", decidedBy: "rigo", items: [1] });
      expect(view.deploys[0].items).toEqual([1]);
      expect(asked.message).toContain("release batch #1");
      expect(asked.message).not.toContain("#3 Sidebar");
      // Cancelling hands the proposal back to wait for Rigo, not withdrawn.
      state = step(state, { op: "deploy-cancel" }, "10:02:00");
      expect(itemsView(state).batches[0].status).toBe("proposed");
    });

    it("G6: a proposal carrying unpassed work isn't approved by Deploy; with none, only passed items go", () => {
      let state = step(
        fourItems(),
        { op: "release-propose", items: [1, 2], summary: "Header and footer" },
        "10:00:00",
        "agent",
      );
      expect(error(state, { op: "deploy-request", urgency: "wait" }, "Rigo")).toMatch(
        /#2, which hasn't passed/,
      );
      state = step(state, { op: "release-withdraw", batch: 1 }, "10:01:00", "agent");
      state = step(state, { op: "deploy-request", urgency: "wait" }, "10:02:00");
      expect(itemsView(state).batches.at(-1)).toMatchObject({ status: "approved", items: [1, 3] });
      let nothing = emptyItems();
      nothing = step(nothing, { op: "create", title: "Open" }, "09:00:00");
      expect(error(nothing, { op: "deploy-request", urgency: "wait" }, "Rigo")).toMatch(
        /no item has passed your checks/,
      );
    });

    it("C10: deploy done marks only the batch's items deployed", () => {
      let state = step(
        fourItems(),
        { op: "release-propose", items: [1], summary: "Header" },
        "10:00:00",
        "agent",
      );
      state = step(state, { op: "release-approve", batch: 1 }, "10:01:00");
      state = step(state, { op: "deploy-start" }, "10:02:00", "agent");
      state = step(state, { op: "deploy-done", text: "live" }, "10:03:00", "agent");
      const view = itemsView(state);
      expect(view.items.map((item) => [item.number, item.deployedAt ?? null])).toEqual([
        [1, at("10:03:00")],
        [2, null],
        [3, null],
        [4, null],
      ]);
      expect(view.deploys[0].items).toEqual([1]);
    });

    it("G4: a helper can't propose, start or finish a release on the dev thread's items", () => {
      let state = step(
        fourItems(),
        { op: "release-propose", items: [1], summary: "Header" },
        "10:00:00",
        "agent",
      );
      state = step(state, { op: "release-approve", batch: 1 }, "10:01:00");
      const helper = { actor: "helper-thread-9" };
      expect(
        error(state, { op: "release-propose", items: [1], summary: "x" }, "agent", helper),
      ).toMatch(/helper never/);
      expect(error(state, { op: "deploy-start" }, "agent", helper)).toMatch(/helper never/);
      state = step(state, { op: "deploy-start" }, "10:02:00", "agent");
      expect(error(state, { op: "deploy-done", text: "x" }, "agent", helper)).toMatch(
        /helper never/,
      );
      // A helper's check-ins still land.
      step(
        state,
        { op: "progress", item: 2, stage: "building", text: "x" },
        "10:03:00",
        "agent",
        helper,
      );
    });

    it("one release per repo: a deploy can't start while another chat on the repo is deploying", () => {
      let state = step(
        fourItems(),
        { op: "release-propose", items: [1], summary: "Header" },
        "10:00:00",
        "agent",
      );
      state = step(state, { op: "release-approve", batch: 1 }, "10:01:00");
      expect(error(state, { op: "deploy-start" }, "agent", { repoBusy: "ticket-chat-2" })).toMatch(
        /Another chat on this repo is deploying \(ticket-chat-2\)/,
      );
    });

    it("#89 Deploy anyway: one press approves a proposal carrying unpassed work, logged on the batch and the item's History", () => {
      let state = step(
        fourItems(),
        { op: "release-propose", items: [1, 2], summary: "Header and footer" },
        "10:00:00",
        "agent",
      );
      // Only Rigo, and only through Deploy (the agent can't ask for a deploy at all).
      expect(
        error(state, { op: "deploy-request", urgency: "wait", anyway: { reason: "x" } }),
      ).toMatch(/Only Rigo asks/);
      expect(error(state, { op: "release-override", bypass: true, reason: "x" })).toMatch(
        /Only Rigo deploys anyway/,
      );
      const asked = changeItems(
        state,
        { op: "deploy-request", urgency: "now", anyway: { reason: "demo at 3" } },
        { at: at("10:01:00"), by: "Rigo", id: "r1", actor: "dev-thread-1", owner: "dev-thread-1" },
      );
      expect(asked.error).toBeUndefined();
      state = asked.state;
      const view = itemsView(state);
      expect(view.batches).toHaveLength(1);
      expect(view.batches[0]).toMatchObject({
        status: "approved",
        decidedBy: "rigo",
        items: [1, 2],
        bypass: { by: "rigo", reason: "demo at 3", unpassed: [2], carried: [] },
      });
      expect(view.batches[0].log.at(-1)).toMatchObject({
        what: "deploy anyway",
        note: "#2 not passed: demo at 3",
      });
      expect(view.deploys[0]).toMatchObject({ status: "requested", items: [1, 2], bypass: true });
      const footer = view.items.find((item) => item.number === 2);
      expect(footer.comments.at(-1)).toMatchObject({
        kind: "note",
        by: "Rigo",
        via: "bypass",
        text: "Deployed anyway before passing (bypass, batch #1): demo at 3",
      });
      // A record of the press, not feedback: the item stays where it was.
      expect(footer.status).not.toBe("done");
      // The deploy starts on that batch.
      state = step(state, { op: "deploy-start" }, "10:02:00", "agent");
      expect(itemsView(state).deploys[0].batch).toBe(view.batches[0].id);
    });

    it("#89 Deploy anyway: the reason is optional; cancelling hands the proposal back unbypassed", () => {
      let state = step(
        fourItems(),
        { op: "release-propose", items: [1, 2], summary: "Header and footer" },
        "10:00:00",
        "agent",
      );
      state = step(state, { op: "deploy-request", urgency: "wait", anyway: {} }, "10:01:00");
      expect(itemsView(state).batches[0].bypass.reason).toBeNull();
      expect(itemsView(state).items[1].comments.at(-1).text).toMatch(/no reason given/);
      state = step(state, { op: "deploy-cancel" }, "10:02:00");
      expect(itemsView(state).batches[0].status).toBe("proposed");
      expect(itemsView(state).batches[0].bypass).toBeUndefined();
      // Nothing held back: plain Deploy is the button.
      let clean = step(
        fourItems(),
        { op: "release-propose", items: [1], summary: "Header" },
        "10:00:00",
        "agent",
      );
      expect(error(clean, { op: "deploy-request", urgency: "wait", anyway: {} }, "Rigo")).toMatch(
        /Nothing here is held back/,
      );
      clean = step(clean, { op: "deploy-request", urgency: "wait" }, "10:01:00");
      expect(itemsView(clean).batches[0].bypass).toBeUndefined();
    });

    it("#89 Deploy anyway keeps #69: an unflaggable unpassed item blocks until the second confirm names it", () => {
      let state = fourItems();
      state = step(state, { op: "flag", item: 2, none: "schema change" }, "09:30:00", "agent");
      state = step(
        state,
        { op: "progress", item: 2, stage: "merged", text: "Merged at abc1234" },
        "09:31:00",
        "agent",
      );
      expect(error(state, { op: "deploy-request", urgency: "wait" }, "Rigo")).toMatch(
        /#2 Footer can't sit behind a flag/,
      );
      // Deploy anyway without the second confirm still blocks, naming it.
      expect(
        error(state, { op: "deploy-request", urgency: "wait", anyway: { reason: "go" } }, "Rigo"),
      ).toMatch(/#2 Footer .*Tick the confirm naming it/);
      // Naming another item isn't the confirm.
      expect(
        error(
          state,
          { op: "deploy-request", urgency: "wait", anyway: { reason: "go", carry: [3] } },
          "Rigo",
        ),
      ).toMatch(/#2 Footer/);
      state = step(
        state,
        { op: "deploy-request", urgency: "wait", anyway: { reason: "go", carry: [2] } },
        "10:00:00",
      );
      const [batch] = itemsView(state).batches;
      expect(batch).toMatchObject({
        status: "approved",
        items: [1, 3, 2],
        bypass: { unpassed: [2], carried: [2] },
      });
      expect(itemsView(state).items[1].comments.at(-1).text).toMatch(
        /carried live with no flag: go/,
      );
      // The carried item no longer holds this batch's deploy back.
      state = step(state, { op: "deploy-start" }, "10:01:00", "agent");
      expect(itemsView(state).deploys[0].batch).toBe(batch.id);
    });

    it("Rigo's override: his alone, with a reason, approved at once and logged as an override", () => {
      const state = fourItems();
      expect(error(state, { op: "release-override", reason: "hub down" })).toMatch(
        /Only Rigo overrides/,
      );
      expect(error(state, { op: "release-override" }, "Rigo")).toMatch(/Say why/);
      const next = step(state, { op: "release-override", reason: "hub was down" }, "10:00:00");
      const [batch] = itemsView(next).batches;
      expect(batch).toMatchObject({
        status: "approved",
        override: true,
        items: [1, 3],
        reason: "hub was down",
        decidedBy: "rigo",
      });
      expect(batch.log.at(-1)).toMatchObject({ what: "override", note: "hub was down" });
    });
  });
});

describe("messages from the phone (#8)", () => {
  const rigo = { at: "2026-12-07T10:00:00.000Z", by: "Rigo", id: "p1" };
  it("Do it next files an item and queues it for the agent at once, once", () => {
    const { state, item } = changeItems(
      null,
      { op: "create", title: "Vendor history tab", details: "Vendor history next.", tell: "next" },
      rigo,
    );
    expect(item.handedAt).toBe(rigo.at);
    expect(state.phoneWakes).toHaveLength(1);
    expect(state.phoneWakes[0]).toMatchObject({ id: "fleet-wake:phone-p1", mode: "queue" });
    expect(state.phoneWakes[0].text).toMatch(/do this next/);
    expect(state.phoneWakes[0].text).toMatch(/Vendor history next\./);
    expect(state.phoneWakes[0].text).toMatch(/Work Item #1/);
    // The hub's change wake doesn't tell it again.
    expect(wakeDue(state, Date.parse(rigo.at) + 60_000)).toBeNull();
  });
  it("Stop and do this now steers the running turn", () => {
    const { state } = changeItems(null, { op: "create", title: "Fix it", tell: "now" }, rigo);
    expect(state.phoneWakes[0].mode).toBe("steer");
    expect(state.phoneWakes[0].text).toMatch(/stop at the next safe point/);
  });
  it("a message without an item queues alongside earlier ones; only Rigo sends", () => {
    let { state } = changeItems(null, { op: "message", text: "Colour key is fine" }, rigo);
    ({ state } = changeItems(
      state,
      { op: "message", text: "Ship it", tell: "now" },
      {
        ...rigo,
        id: "p2",
      },
    ));
    expect(state.phoneWakes.map((wake) => wake.mode)).toEqual(["queue", "steer"]);
    expect(state.items).toHaveLength(0);
    expect(
      changeItems(state, { op: "message", text: "x" }, { ...rigo, by: "agent" }).error,
    ).toMatch(/Only Rigo/);
    expect(changeItems(state, { op: "message", text: "  " }, rigo).error).toMatch(/needs text/);
    expect(changeItems(state, { op: "message", text: "x", tell: "later" }, rigo).error).toMatch(
      /tell is/,
    );
  });
  it("a check can say it needs a computer, and Rigo can set a reminder on it", () => {
    let { state, item } = changeItems(null, { op: "create", title: "Export" }, rigo);
    ({ state } = changeItems(
      state,
      {
        op: "comment",
        item: item.id,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Open the Excel file",
        where: "computer",
      },
      { ...rigo, by: "agent", id: "t1" },
    ));
    expect(state.items[0].comments[0].where).toBe("computer");
    ({ state } = changeItems(state, { op: "not-phone", item: item.id, test: "t1" }, rigo));
    expect(state.items[0].comments[0].notPhoneAt).toBe(rigo.at);
    ({ state } = changeItems(
      state,
      { op: "not-phone", item: item.id, test: "t1", on: false },
      rigo,
    ));
    expect(state.items[0].comments[0].notPhoneAt).toBeUndefined();
  });
});

describe("the For you box (#9)", () => {
  const at = (minute) => `2026-12-08T10:${String(minute).padStart(2, "0")}:00Z`;
  const step = (state, body, by, minute, id = `f${minute}`) => {
    const result = changeItems(state, body, { at: at(minute), by, id });
    if (result.error) throw new Error(result.error);
    return result.state;
  };
  const rigo = "rigo@example.com";
  const view = (state) => itemsView(state).items[0].forYou;

  it("is missing on an open item until the agent sets it, and only the agent can", () => {
    let state = step(null, { op: "create", title: "Header" }, rigo, 1);
    expect(view(state)).toMatchObject({ next: null, missing: true, stale: false, answer: null });
    expect(
      changeItems(state, { op: "foryou", item: 1, next: "Tap Reopen" }, { at: at(2), by: rigo })
        .error,
    ).toMatch(/Only the agent/);
    expect(
      changeItems(state, { op: "foryou", item: 1, next: " " }, { at: at(2), by: "agent" }).error,
    ).toMatch(/next/);
    state = step(
      state,
      { op: "foryou", item: 1, answer: "Yes, it was the cache", next: "Tap Reopen" },
      "agent",
      3,
    );
    expect(view(state)).toMatchObject({
      answer: "Yes, it was the cache",
      answerFrom: "agent",
      next: "Tap Reopen",
      at: at(3),
      stale: false,
      missing: false,
    });
    // The item's three lines: what was asked is kept; where it stands is said again or gone.
    state = step(
      state,
      { op: "foryou", item: 1, next: "Pass it", asked: "A header", stands: "Built" },
      "agent",
      4,
    );
    expect(view(state)).toMatchObject({ asked: "A header", stands: "Built" });
    state = step(state, { op: "foryou", item: 1, next: "Nothing" }, "agent", 5);
    expect(view(state)).toMatchObject({ asked: "A header", stands: null });
    // A check-in can carry the lines too, and keeps the next step it doesn't name.
    const checkIn = { op: "progress", item: 1, stage: "building", text: "", stands: "In review" };
    expect(view(step(state, checkIn, "agent", 6))).toMatchObject({
      asked: "A header",
      stands: "In review",
      next: "Nothing",
      at: at(6),
    });
    // Setting it is not history: no comment, and nothing for the agent to read back.
    expect(state.items[0].comments).toEqual([]);
    state = step(state, { op: "foryou", item: 1, clear: true }, "agent", 6);
    expect(view(state).missing).toBe(true);
  });

  it("goes stale when Rigo writes after it, and the answer falls back to the agent's reply", () => {
    let state = step(null, { op: "create", title: "Header" }, rigo, 1);
    state = step(state, { op: "foryou", item: 1, answer: "Old answer", next: "Look" }, "agent", 2);
    state = step(state, { op: "comment", item: 1, text: "Why is it blue?" }, rigo, 3);
    expect(view(state)).toMatchObject({ stale: true, answer: null, next: "Look" });
    state = step(state, { op: "progress", item: 1, stage: "building", text: "on it" }, "agent", 4);
    expect(view(state).answer).toBeNull();
    state = step(state, { op: "comment", item: 1, text: "Blue is the link colour" }, "agent", 5);
    expect(view(state)).toMatchObject({
      stale: true,
      answer: "Blue is the link colour",
      answerFrom: "note",
    });
    state = step(state, { op: "foryou", item: 1, next: "Check it is grey now" }, "agent", 6);
    expect(view(state)).toMatchObject({
      stale: false,
      answer: "Blue is the link colour",
      answerFrom: "note",
      next: "Check it is grey now",
    });
  });

  it("leaves what is raised open when he writes about something else", () => {
    let state = step(null, { op: "create", title: "Header" }, rigo, 1);
    state = step(
      state,
      { op: "block", item: 1, kind: "stuck", type: "blocking", text: "Which key?" },
      "agent",
      2,
    );
    const write = { op: "comment", item: 1, text: "Too long", reply: "feedback" };
    const kept = step(state, { ...write, keepRaised: true }, rigo, 3);
    expect(kept.items[0].blocked.answeredAt).toBeNull();
    expect(kept.items[0].comments.at(-1)).toMatchObject({ reply: "feedback" });
    expect(step(state, write, rigo, 3).items[0].blocked.answeredAt).toBe(at(3));
  });

  it("a pass or fail makes it stale too", () => {
    let state = step(null, { op: "create", title: "Header" }, rigo, 1);
    state = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Fits",
      },
      "agent",
      2,
      "t1",
    );
    state = step(state, { op: "foryou", item: 1, next: "Pass or fail Fits" }, "agent", 3);
    expect(view(state).stale).toBe(false);
    state = step(state, { op: "result", item: 1, test: "t1", outcome: "fail" }, rigo, 4);
    expect(view(state).stale).toBe(true);
  });

  it("lists the agent's posts Rigo hasn't opened, newest first, until he opens the item", () => {
    let state = step(null, { op: "create", title: "Header" }, rigo, 1);
    state = step(state, { op: "comment", item: 1, text: "Fixed\nmore" }, "agent", 2, "n1");
    state = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Fits",
      },
      "agent",
      3,
      "t1",
    );
    expect(view(state).unopened).toEqual([
      { id: "t1", kind: "test", at: at(3), text: "Fits" },
      { id: "n1", kind: "note", at: at(2), text: "Fixed" },
    ]);
    state = step(state, { op: "seen", item: 1 }, rigo, 4);
    expect(view(state).unopened).toEqual([]);
  });

  it("is not missing on a Done item", () => {
    let state = step(null, { op: "create", title: "Header" }, rigo, 1);
    state = step(state, { op: "status", item: 1, status: "done" }, rigo, 2);
    expect(view(state).missing).toBe(false);
  });
});

describe("Done needs a passed card newer than Rigo's feedback (#83)", () => {
  const at = (s) => `2026-12-10T${s}Z`;
  const run = (state, body, time, by = "rigo@example.com") => {
    const result = changeItems(state, body, { at: at(time), by, id: `f${time}` });
    if (result.error) throw new Error(result.error);
    return result;
  };
  const card = (state, time) =>
    run(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Header fits",
      },
      time,
      "agent",
    );
  const passedItem = () => {
    let { state } = run(emptyItems(), { op: "create", title: "x" }, "11:00:00");
    const t = card(state, "11:10:00");
    state = run(
      t.state,
      { op: "result", item: 1, test: t.comment.id, outcome: "pass" },
      "11:20:00",
    ).state;
    expect(state.items[0].status).toBe("done");
    return state;
  };

  it("a screenshot from Rigo after the last card reopens it to Test, and agent notes keep it there", () => {
    let state = passedItem();
    state = run(
      state,
      { op: "comment", item: 1, kind: "shot", images: ["0123456789abcdef01234567.png"] },
      "11:58:00",
    ).state;
    expect(state.items[0].status).toBe("test");
    state = run(
      state,
      { op: "comment", item: 1, kind: "note", text: "fixed the header" },
      "12:10:00",
      "agent",
    ).state;
    expect(state.items[0].status).toBe("test");
    expect(resettleAll({ chat: state })).toBe(0);
    expect(state.items[0].status).toBe("test");
  });

  it("a new card passed after the feedback makes it Done again", () => {
    let state = passedItem();
    state = run(
      state,
      { op: "comment", item: 1, kind: "note", text: "still wraps on my phone" },
      "11:58:00",
    ).state;
    expect(state.items[0].status).toBe("test");
    const t = card(state, "12:15:00");
    state = run(
      t.state,
      { op: "result", item: 1, test: t.comment.id, outcome: "pass" },
      "12:20:00",
    ).state;
    expect(state.items[0].status).toBe("done");
  });

  it("Rigo's status-change reasons and block answers aren't feedback", () => {
    let state = passedItem();
    state = run(
      state,
      { op: "status", item: 1, status: "agent", reason: "one more tweak" },
      "11:30:00",
    ).state;
    state = run(
      state,
      { op: "comment", item: 1, kind: "note", text: "tweaked" },
      "11:40:00",
      "agent",
    ).state;
    expect(state.items[0].status).toBe("done");
  });
});

describe("wakes carry Rigo's full answer (#73)", () => {
  const longQuestion =
    "How should Rigo sign in on the hub: a simple password, a passkey, or Tailscale identity headers, and should it expire after a day or stay signed in on his own devices until he signs out?";
  const changesOf = (state) => itemsView(state).items[0].unread;

  it("an answer to a long question reaches the wake whole", () => {
    const step = (state, body, time, by = "Rigo") => {
      const result = changeItems(state, body, {
        at: `2026-12-04T${time}.000Z`,
        by,
        id: `a${time}`,
      });
      if (result.error) throw new Error(result.error);
      return result;
    };
    let state = step(emptyItems(), { op: "mode", mode: "realtime" }, "15:00:00").state;
    state = step(state, { op: "create", title: "Sign-in" }, "15:00:01").state;
    const asked = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: longQuestion,
        options: ["Password: go with Password", "Passkey: go with Passkey"],
        rec: "Password",
        changes: "What happens next",
      },
      "15:00:02",
      "agent",
    );
    state = step(
      asked.state,
      {
        op: "answer",
        item: 1,
        question: asked.comment.id,
        answer: "Right now just use simple password",
      },
      "15:00:03",
    ).state;
    expect(changesOf(state).at(-1)).toContain("Right now just use simple password");
    const woken = planWake(state, "t1", "2026-12-04T15:01:00.000Z");
    expect(woken.wake.text).toContain("Right now just use simple password");
  });

  it("a long note or failed check is relayed up to 1,000 characters, then points at the item", () => {
    let state = apply(emptyItems(), { op: "create", title: "Header" }).state;
    const long = `${"word ".repeat(300)}END`;
    state = apply(state, { op: "comment", item: 1, kind: "note", text: long }).state;
    const note = changesOf(state).at(-1);
    expect(note.startsWith(`note: ${long.slice(0, 1000)}`)).toBe(true);
    expect(note).toMatch(/… \(more on the item\)$/);
    const carded = apply(
      state,
      {
        op: "comment",
        item: 1,
        kind: "test",
        text: "Check the header",
        build: "abc1234",
        preview: "http://localhost:5740/x",
      },
      "agent",
    );
    const why = "Still overlaps the menu on the phone.\nSee the second line too: it wraps.";
    state = apply(carded.state, {
      op: "result",
      item: 1,
      test: carded.comment.id,
      outcome: "fail",
      text: why,
    }).state;
    expect(changesOf(state).at(-1)).toContain("it wraps.");
  });
});
