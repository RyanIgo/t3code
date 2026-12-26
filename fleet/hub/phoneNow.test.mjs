import { describe, expect, it } from "vite-plus/test";

import { isSnoozeWrite, needSnoozeBody, needsList } from "./needs.mjs";
import { needsView, rowSnoozesOf, snoozeRow } from "./phoneNow.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { emptyItems } from "./workItems.mjs";

const step = (state, body, at, by = "Rigo") => {
  const result = changeItems(state, body, { at, by, id: `n${at}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};
const chats = new Map([["a", { environmentId: "e1", title: "Precon" }]]);
const now = Date.parse("2026-12-07T10:10:00Z");

/** What a question or approval carries under the entry rules: what each choice does, a pick, what it changes. */
const ruled = {
  options: ["Reboot: restart it tonight", "Wait: leave it until Monday"],
  rec: "Reboot",
  changes: "When the sync runs again",
};

function raised(kind, extra = {}) {
  const s = step(emptyItems(), { op: "create", title: "Datto sync" }, "2026-12-07T10:00:00Z");
  const rules = kind === "question" || kind === "approval" ? ruled : {};
  return step(
    s,
    { op: "block", type: "blocking", item: 1, kind, text: "Needs a reboot", ...rules, ...extra },
    "2026-12-07T10:01:00Z",
    "agent",
  );
}

describe("phone or computer", () => {
  it("derives it from the kind: approvals and questions on the phone, stuck and issues at a computer", () => {
    const where = (kind) => needsList({ a: raised(kind) }, chats, now).needs[0].where;
    expect(where("approval")).toBe("phone");
    expect(where("question")).toBe("phone");
    expect(where("stuck")).toBe("computer");
    expect(where("issue")).toBe("computer");
  });

  it("takes the agent's say over the derived one, and rejects anything else", () => {
    expect(needsList({ a: raised("stuck", { where: "phone" }) }, chats, now).needs[0].where).toBe(
      "phone",
    );
    const bad = changeItems(
      step(emptyItems(), { op: "create", title: "x" }, "2026-12-07T10:00:00Z"),
      { op: "block", type: "blocking", item: 1, kind: "stuck", text: "y", where: "tablet" },
      { at: "2026-12-07T10:01:00Z", by: "agent", id: "z" },
    );
    expect(bad.error).toMatch(/where/);
  });

  it("'Not doable from my phone' moves a question to the computer and out of Answer, and back", () => {
    const asked = raised("question");
    expect(needsView({ a: asked }, chats, [], now).asks).toHaveLength(1);
    const parked = step(asked, { op: "not-phone", item: 1 }, "2026-12-07T10:02:00Z");
    expect(parked.items[0].blocked.answeredAt).toBeNull();
    expect(parked.items[0].changes).toEqual(asked.items[0].changes);
    const view = needsView({ a: parked }, chats, [], now);
    expect(view.asks).toEqual([]);
    expect(view.needs[0].where).toBe("computer");
    const back = step(parked, { op: "not-phone", item: 1, on: false }, "2026-12-07T10:03:00Z");
    expect(needsView({ a: back }, chats, [], now).asks).toHaveLength(1);
    expect(
      changeItems(asked, { op: "not-phone", item: 1 }, { at: "x", by: "agent", id: "q" }).error,
    ).toMatch(/Only Rigo/);
  });
});

describe("the phone's Now", () => {
  it("lines up a chat's question cards for the Answer tab, oldest first, and parks one on request", () => {
    let s = step(emptyItems(), { op: "create", title: "Alternates" }, "2026-12-07T10:00:00Z");
    s = step(
      s,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Which round?",
        options: ["March: bid in the March round", "May: bid in the May round"],
        rec: "March",
        changes: "Which round the alternates go in",
      },
      "2026-12-07T10:01:00Z",
      "agent",
    );
    s = step(
      s,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Own column?",
        options: ["Yes: alternates get their own column", "No: alternates stay in the base column"],
        rec: "Yes",
        changes: "Where alternates show on the sheet",
      },
      "2026-12-07T10:02:00Z",
      "agent",
    );
    const { asks } = needsView({ a: s }, chats, [], now);
    expect(asks.map((ask) => [ask.text, ask.chat, ask.item.number])).toEqual([
      ["Which round?", "Precon", 1],
      ["Own column?", "Precon", 1],
    ]);
    const first = asks[0].question;
    const parked = step(s, { op: "not-phone", item: 1, question: first }, "2026-12-07T10:03:00Z");
    expect(needsView({ a: parked }, chats, [], now).asks.map((ask) => ask.text)).toEqual([
      "Own column?",
    ]);
    const answered = step(
      parked,
      { op: "answer", item: 1, question: asks[1].question, answer: "Yes" },
      "2026-12-07T10:04:00Z",
    );
    expect(needsView({ a: answered }, chats, [], now).asks).toEqual([]);
  });

  it("lists snoozed alerts with when they come back, and un-snoozing brings them back", () => {
    const snoozed = step(
      raised("stuck"),
      { op: "snooze", item: 1, until: "2026-12-07T13:00:00Z" },
      "2026-12-07T10:05:00Z",
    );
    const view = needsView({ a: snoozed }, chats, [], now);
    expect(view.needs).toEqual([]);
    expect(view.snoozedNeeds).toMatchObject([
      { text: "Needs a reboot", where: "computer", until: "2026-12-07T13:00:00.000Z" },
    ]);
    const back = step(
      snoozed,
      { op: "snooze", item: 1, until: "2026-12-07T10:06:00Z" },
      "2026-12-07T10:06:00Z",
    );
    expect(needsView({ a: back }, chats, [], now).needs).toHaveLength(1);
  });

  it("shows open hot fix tickets and items with checks to test", () => {
    let s = step(emptyItems(), { op: "create", title: "Review page" }, "2026-12-07T10:00:00Z");
    s = step(
      s,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Opens on Items",
      },
      "2026-12-07T10:01:00Z",
      "agent",
    );
    const tickets = [
      { id: "t1", app: "Precon", type: "hotfix", title: "Export broken", state: "working" },
      { id: "t2", app: "Precon", type: "hotfix", title: "Old", state: "closed" },
      { id: "t3", app: "Precon", type: "request", title: "Small", state: "open" },
    ];
    const view = needsView({ a: s }, chats, tickets, now);
    expect(view.hotfixes.map((t) => t.id)).toEqual(["t1"]);
    expect(view.toTest).toMatchObject([{ chat: "Precon", item: { number: 1 }, toTest: 1 }]);
  });

  it("names an unreported chat's checks by its repo page and agent, not the raw project (#61)", () => {
    let s = step(emptyItems(), { op: "create", title: "Phone bar" }, "2026-12-07T10:00:00Z");
    s = step(
      s,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Mic shows",
      },
      "2026-12-07T10:01:00Z",
      "agent",
    );
    const apps = new Map([["t3code", "Dev platform (T3 + agents)"]]);
    const unreported = { ...s, app: "t3code (fleet fork)" };
    const recorded = { ...s, app: "t3code (fleet fork)", record: "Precon|frontend" };
    const view = needsView({ x: unreported, y: recorded }, chats, [], now, {}, apps);
    expect(view.toTest.map((row) => [row.app, row.agent, row.chat])).toEqual([
      ["Dev platform (T3 + agents)", null, null],
      ["Precon", "Front-end developer", null],
    ]);
  });

  it("moves a snoozed hot fix from Urgent to Snoozed, and back when it's due", () => {
    const tickets = [
      {
        id: "t1",
        app: "Precon",
        type: "hotfix",
        title: "Export broken",
        state: "working",
        snoozedUntil: "2026-12-07T11:10:00.000Z",
      },
      {
        id: "t2",
        app: "Precon",
        type: "hotfix",
        title: "Due",
        state: "open",
        snoozedUntil: "2026-12-07T10:00:00.000Z",
      },
    ];
    const view = needsView({}, chats, tickets, now);
    expect(view.hotfixes.map((t) => t.id)).toEqual(["t2"]);
    expect(view.snoozedTickets).toMatchObject([
      { id: "t1", title: "Export broken", until: "2026-12-07T11:10:00.000Z" },
    ]);
  });

  it("snoozes a row the hub has no record of, and un-snoozes it", () => {
    const doc = {};
    const at = "2026-12-07T10:05:00.000Z";
    const body = {
      key: "chat:e1:a",
      until: "2026-12-07T11:05:00Z",
      rowAt: "2026-12-07T10:00:00Z",
      title: "Precon",
      detail: "Approval",
    };
    expect(snoozeRow(doc, body, at).snoozes).toMatchObject([{ key: "chat:e1:a", title: "Precon" }]);
    expect(needsView({}, chats, [], now, rowSnoozesOf(doc)).rowSnoozes).toMatchObject([
      { key: "chat:e1:a", until: "2026-12-07T11:05:00.000Z", rowAt: "2026-12-07T10:00:00Z" },
    ]);
    // Past its time it is gone from the feed, and the next change drops it.
    expect(
      needsView({}, chats, [], Date.parse("2026-12-07T12:00:00Z"), rowSnoozesOf(doc)).rowSnoozes,
    ).toEqual([]);
    expect(
      snoozeRow(doc, { key: "asks:a", until: null }, "2026-12-07T12:00:00.000Z").snoozes,
    ).toEqual([]);
    expect(doc.rowSnoozes).toEqual({});
    snoozeRow(doc, body, at);
    expect(snoozeRow(doc, { key: "chat:e1:a", until: null }, at).snoozes).toEqual([]);
    expect(snoozeRow(doc, { ...body, by: "agent" }, at).error).toMatch(/Only Rigo/);
    expect(snoozeRow(doc, { ...body, key: "nope" }, at).error).toMatch(/key/);
  });

  it("#99: keeps honoring a row the phone snoozed before the one snooze write", () => {
    const older = { until: "2026-12-07T11:00:00.000Z", rowAt: "x", title: "Old", detail: "" };
    const doc = {
      phoneSnoozes: {
        "asks:a": older,
        "need:gone": { ...older, until: "2026-12-07T09:00:00.000Z" },
      },
    };
    expect(needsView({}, chats, [], now, rowSnoozesOf(doc)).rowSnoozes).toEqual([
      { key: "asks:a", ...older },
    ]);
    // Another row's snooze keeps it (dropping only the expired one); its own new snooze replaces it.
    const at = "2026-12-07T10:05:00.000Z";
    snoozeRow(doc, { key: "chat:e1:a", until: "2026-12-07T12:00:00Z", rowAt: "y" }, at);
    expect(doc.phoneSnoozes).toEqual({ "asks:a": older });
    expect(needsView({}, chats, [], now, rowSnoozesOf(doc)).rowSnoozes.map((s) => s.key)).toEqual([
      "asks:a",
      "chat:e1:a",
    ]);
    snoozeRow(doc, { key: "asks:a", until: null }, at);
    expect(doc.phoneSnoozes).toBeUndefined();
    expect(rowSnoozesOf(doc)).toEqual({ "chat:e1:a": expect.objectContaining({ rowAt: "y" }) });
  });
});

describe("one Needs you (#99)", () => {
  it("serves the computer and the phone: every need, item questions included, and the phone's rows", () => {
    let s = step(emptyItems(), { op: "create", title: "Header" }, "2026-12-07T10:00:00Z");
    s = step(
      s,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Blue or green?",
        options: ["Blue: the brand blue header", "Green: the old green header"],
        rec: "Blue",
        changes: "The header colour",
      },
      "2026-12-07T10:02:00Z",
      "agent",
    );
    const view = needsView({ a: s }, chats, [], now);
    expect(Object.keys(view).toSorted()).toEqual(
      [
        "asks",
        "count",
        "firstRoles",
        "held",
        "hotfixes",
        "later",
        "needs",
        "review",
        "rowSnoozes",
        "snoozed",
        "snoozedNeeds",
        "snoozedTickets",
        "toTest",
        "typeOrder",
      ].toSorted(),
    );
    expect(view.needs).toEqual(needsList({ a: s }, chats, now).needs);
    expect(view.needs.some((need) => need.question !== undefined)).toBe(true);
    expect(view.asks.map((ask) => ask.text)).toEqual(["Blue or green?"]);
  });

  it("turns a Needs you entry into its one snooze op; direct snooze ops are refused elsewhere", () => {
    const until = "2026-12-07T12:00:00.000Z";
    const item = { id: "i1" };
    expect(needSnoozeBody({ item, stalled: true }, until)).toEqual({
      op: "stall-ack",
      item: "i1",
      until,
    });
    expect(needSnoozeBody({ item: null, chatAsk: "c1" }, until)).toMatchObject({
      op: "chat-ask-snooze",
      chatAsk: "c1",
    });
    expect(needSnoozeBody({ item, question: "q1" }, until)).toMatchObject({
      op: "question-snooze",
      question: "q1",
    });
    expect(needSnoozeBody({ item }, until)).toEqual({ op: "snooze", item: "i1", until });
    expect(isSnoozeWrite({ op: "snooze" })).toBe(true);
    expect(isSnoozeWrite({ op: "stall-ack", until })).toBe(true);
    expect(isSnoozeWrite({ op: "stall-ack" })).toBe(false);
    expect(isSnoozeWrite({ op: "answer" })).toBe(false);
  });
});

describe("a ticket opened from the panel (#13)", () => {
  const onMachine = new Map([
    ["agent-1", { environmentId: "e2", title: "Ticket: AP access", machine: "igo-dell" }],
  ]);
  const ticket = {
    id: "t1",
    app: "Data warehouse",
    type: "hotfix",
    title: "AP company 004 access",
    who: "Kmikes",
    state: "you",
    waitingFor: "Review the resolution and close",
    agent: "agent-1",
    branch: "fix/ap-004",
    link: "https://github.com/cfevans/dw/pull/9",
    steps: [{ text: "Granted the role", at: "2026-12-07T10:02:00Z" }],
    messages: [
      { from: "them", text: "I can't see company 004", at: "2026-12-07T10:00:00Z" },
      { from: "draft", text: "You have access now.", at: "2026-12-07T10:03:00Z" },
    ],
    summary: {
      issue: "Kmikes couldn't see AP company 004.",
      resolution: "Granted the AP role.",
      procore: null,
      at: "2026-12-07T10:03:00Z",
    },
    updatedAt: "2026-12-07T10:03:00Z",
  };

  it("carries the summaries, what was said (no old drafts), steps, branch, link and the agent chat with its machine", () => {
    const [row] = needsView({}, onMachine, [ticket], now).hotfixes;
    expect(row).toMatchObject({
      waitingFor: "Review the resolution and close",
      branch: "fix/ap-004",
      link: "https://github.com/cfevans/dw/pull/9",
      steps: [{ text: "Granted the role" }],
      summary: { issue: "Kmikes couldn't see AP company 004.", resolution: "Granted the AP role." },
      messages: [{ from: "them" }],
      agent: {
        threadId: "agent-1",
        environmentId: "e2",
        chat: "Ticket: AP access",
        machine: "igo-dell",
      },
    });
  });

  it("keeps the agent chat when its machine hasn't reported, and has none without an agent", () => {
    expect(needsView({}, new Map(), [ticket], now).hotfixes[0].agent).toEqual({
      threadId: "agent-1",
      environmentId: null,
      chat: null,
      machine: null,
    });
    expect(needsView({}, onMachine, [{ ...ticket, agent: null }], now).hotfixes[0].agent).toBe(
      null,
    );
  });

  it("names the machine of every chat row", () => {
    const mapped = new Map([["a", { environmentId: "e1", title: "Precon", machine: "hp-igo" }]]);
    expect(needsList({ a: raised("stuck") }, mapped, now).needs[0].machine).toBe("hp-igo");
    expect(needsList({ a: raised("stuck") }, chats, now).needs[0].machine).toBe(null);
  });
});
