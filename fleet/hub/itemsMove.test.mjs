import { describe, expect, it } from "vite-plus/test";

import { activityView } from "./activity.mjs";
import {
  lastMoveTo,
  movedAway,
  movedMeanwhile,
  movedNotice,
  movedWriteError,
  moveItems,
  moveSenderError,
  undoMove,
  withMovedParents,
} from "./itemsMove.mjs";
import { currentChat } from "./records.mjs";
import { changeItems, MAX_PHONE_WAKES, planWake, tellAgent } from "./workItems.mjs";

const AT = "2026-12-16T10:00:00.000Z";
const LATER = "2026-12-16T11:00:00.000Z";
const APP = "Dev platform";
const OLD = "thread:old-chat-0001";
const NEW = "thread:new-chat-0002";
const HELPER = "thread:helper-chat-03";
const RECORD = `${APP}|frontend`;
const TARGET = {
  environmentId: "env-new",
  machine: "zbook",
  archived: false,
  delegated: false,
  app: APP,
};

/** A hub with something under the old chat's id in every place one is kept. */
const hub = () => ({
  workItems: {
    [OLD]: {
      version: 9,
      humanVersion: 3,
      agentSeen: 9,
      nextNumber: 190,
      mode: "realtime",
      app: APP,
      record: RECORD,
      items: [
        {
          id: "wi_188",
          number: 188,
          title: "Open one",
          status: "agent",
          helper: { thread: HELPER },
          comments: [{ id: "c1", kind: "note", by: "agent", at: AT, text: `See chat ${OLD}` }],
          snoozedUntil: LATER,
        },
        { id: "wi_189", number: 189, title: "Done one", status: "done", comments: [] },
      ],
      generalAsks: { id: "asks", number: 0, comments: [{ id: "g1", kind: "question", text: "?" }] },
      chatAsks: [{ id: "ca1", text: "Allow?", pending: { actor: OLD, body: { op: "mode" } } }],
      batches: [
        { id: "b52", number: 52, status: "used", items: [188], log: [{ by: OLD, at: AT }] },
      ],
      deploys: [{ id: "d52", number: 52, status: "done", steps: [] }],
      activity: [
        { at: AT, op: "create", by: "agent", actor: OLD, stamp: { actor: "agent", chat: OLD } },
      ],
      phoneWakes: [{ id: "w1", text: "Waiting message", at: AT, mode: "queue" }],
    },
    "thread:other-chat-009": { items: [{ id: "wi_1", number: 1, title: "Other", comments: [] }] },
  },
  records: {
    [RECORD]: {
      id: RECORD,
      app: APP,
      mode: "frontend",
      repo: "o/r",
      machine: "envy",
      chat: { threadId: OLD, environmentId: "env-old", since: AT },
      pastChats: [],
      test: { port: 5740, tailscaleUrl: null },
      title: { text: "Shipping", by: OLD, at: AT },
    },
  },
  projects: { [APP]: { machine: "envy", repo: "o/r" } },
  work: {
    [OLD]: { app: APP, role: "frontend", record: RECORD, items: [], next: "Ship it" },
    [HELPER]: { role: "helper", parent: OLD, app: APP },
  },
  backlog: {
    q: { id: "q", queuedFor: { threadId: OLD, at: AT } },
    h: { id: "h", handedTo: { threadId: OLD, at: AT } },
    x: { id: "x", queuedFor: { threadId: HELPER, at: AT } },
  },
  tickets: { t1: { id: "t1", agent: OLD, state: "working" } },
  decisions: { d1: { threadId: OLD, answer: "yes" } },
  people: { rigo: { pins: [{ environmentId: "env-old", threadId: OLD, at: AT }] } },
  asksReminded: { [OLD]: { "wi_188:block": AT } },
  computerReminders: {
    [`${OLD}:wi_188`]: { key: `${OLD}:wi_188`, threadId: OLD, environmentId: "env-old", text: "x" },
  },
  rowSnoozes: { [`chat:${OLD}`]: { until: LATER, at: AT } },
  accountability: { findings: [{ id: "f1", chat: OLD, stamp: { chat: "thread:auditor-01" } }] },
});
/** A message's id before any move gave it a new one. */
const firstId = (wake) => wake.id.split("~")[0];
/** The document with every message under its first id. */
const firstIds = (doc) =>
  JSON.parse(JSON.stringify(doc), (key, value) =>
    key === "phoneWakes" ? value.map((wake) => ({ ...wake, id: firstId(wake) })) : value,
  );
const move = (doc, options = {}) =>
  moveItems(
    doc,
    { from: OLD, to: NEW, target: TARGET, id: "0123456789ab", by: OLD, ...options },
    AT,
  );

describe("moving a chat's Work Items", () => {
  it("carries everything, keeps the numbers, and repoints the record, machine and references", () => {
    const doc = hub();
    const before = structuredClone(doc.workItems[OLD]);
    const result = move(doc);
    expect(result.counts).toMatchObject({
      items: 2,
      openItems: 1,
      releases: 1,
      deploys: 1,
      agentAsks: 1,
      replyQuestions: 1,
      messagesWaiting: 1,
      helpers: 1,
      backlog: 2,
      tickets: 1,
      findings: 1,
      snoozesAndReminders: 2,
    });
    const state = doc.workItems[NEW];
    expect(doc.workItems[OLD]).toBeUndefined();
    expect(state.items).toEqual(before.items);
    expect(state.batches).toEqual(before.batches);
    expect(state.deploys).toEqual(before.deploys);
    expect(state.activity).toEqual(before.activity);
    expect(state.nextNumber).toBe(190);
    // The undelivered message goes to the new chat, and an Allow still runs as the dev thread.
    expect(state.phoneWakes.map(firstId)).toContain("w1");
    expect(state.chatAsks[0].pending.actor).toBe(NEW);
    expect(doc.records[RECORD]).toMatchObject({
      machine: "zbook",
      chat: { threadId: NEW, environmentId: "env-new" },
      pastChats: [{ threadId: OLD, move: "0123456789ab" }],
    });
    expect(doc.projects[APP].machine).toBe("zbook");
    expect(doc.work[HELPER].parent).toBe(NEW);
    expect(doc.work[NEW]).toMatchObject({ role: "frontend", next: "Ship it" });
    expect(doc.work[OLD]).toMatchObject({ retired: { movedTo: NEW } });
    expect(doc.work[OLD].role).toBeUndefined();
    expect(doc.backlog).toMatchObject({
      q: { queuedFor: { threadId: NEW } },
      h: { handedTo: { threadId: NEW } },
      x: { queuedFor: { threadId: HELPER } },
    });
    expect(doc.tickets.t1.agent).toBe(NEW);
    expect(doc.decisions.d1.threadId).toBe(NEW);
    expect(doc.people.rigo.pins[0]).toMatchObject({ threadId: NEW, environmentId: "env-new" });
    expect(doc.asksReminded).toEqual({ [NEW]: { "wi_188:block": AT } });
    expect(doc.computerReminders).toMatchObject({
      [`${NEW}:wi_188`]: { key: `${NEW}:wi_188`, threadId: NEW, environmentId: "env-new" },
    });
    expect(Object.keys(doc.rowSnoozes)).toEqual([`chat:${NEW}`]);
    expect(doc.accountability.findings[0].chat).toBe(NEW);
    expect(doc.workItems["thread:other-chat-009"]).toEqual(
      hub().workItems["thread:other-chat-009"],
    );
  });

  it("leaves the old chat's id only in the history and in the record of the move", () => {
    const doc = hub();
    move(doc);
    const where = [];
    const walk = (value, path) => {
      if (typeof value === "string" && value.includes(OLD)) where.push(path);
      else if (value && typeof value === "object")
        for (const [key, inner] of Object.entries(value)) {
          if (key.includes(OLD)) where.push(`${path}.KEY`);
          walk(inner, `${path}.${key.includes(OLD) ? "OLD" : key.includes(NEW) ? "NEW" : key}`);
        }
    };
    walk(doc, "doc");
    expect(where.sort()).toEqual([
      "doc.records.Dev platform|frontend.move.by",
      "doc.records.Dev platform|frontend.move.from",
      "doc.records.Dev platform|frontend.pastChats.0.threadId",
      "doc.records.Dev platform|frontend.title.by",
      "doc.work.KEY",
      "doc.workItems.NEW.activity.0.actor",
      "doc.workItems.NEW.activity.0.stamp.chat",
      "doc.workItems.NEW.batches.0.log.0.by",
      "doc.workItems.NEW.items.0.comments.0.text",
      "doc.workItems.NEW.movedFrom.0.threadId",
    ]);
  });

  it("no waiting message is lost to the notice, or to messages sent before they're collected", () => {
    const waiting = (name, count) =>
      Array.from({ length: count }, (_, index) => ({
        id: `${name}-${index}`,
        text: `Waiting ${index}`,
        at: AT,
        mode: "queue",
      }));
    for (const count of [MAX_PHONE_WAKES - 1, MAX_PHONE_WAKES]) {
      const doc = hub();
      doc.workItems[OLD].phoneWakes = waiting("old", count);
      doc.workItems[NEW] = { items: [], nextNumber: 1, phoneWakes: waiting("new", 3) };
      move(doc);
      const state = doc.workItems[NEW];
      for (let index = 0; index < MAX_PHONE_WAKES + 5; index += 1)
        tellAgent(state, `Later ${index}`, "next", { at: LATER, id: `later-${index}` });
      const ids = state.phoneWakes.map(firstId);
      expect(ids).toEqual(
        expect.arrayContaining([...waiting("old", count), ...waiting("new", 3)].map((w) => w.id)),
      );
      expect(ids.filter((id) => id.includes("moved-"))).toHaveLength(1);
      expect(ids.filter((id) => id.includes("later-"))).toHaveLength(MAX_PHONE_WAKES);
    }
  });

  it("a second run changes nothing", () => {
    const doc = hub();
    move(doc);
    const after = structuredClone(doc);
    expect(move(doc)).toEqual({ already: true, from: OLD, to: NEW });
    expect(doc).toEqual(after);
  });

  it.each([
    ["an unreported chat", { target: null }, /No machine reports/],
    ["an archived chat", { target: { ...TARGET, archived: true } }, /No machine reports/],
    ["another repo's chat", { target: { ...TARGET, app: "BizDev" } }, /belongs to BizDev/],
    ["a chat with no known repo", { target: { ...TARGET, app: null } }, /no repo the hub knows/],
    ["a delegated helper", { target: { ...TARGET, delegated: true } }, /is a helper/],
    ["the auditor", { auditor: NEW }, /is a helper or the auditor/],
    ["itself", { to: OLD }, /can't be this chat/],
    ["a repo releasing elsewhere", { busyElsewhere: "thread:z" }, /running a release/],
  ])("refuses %s and changes nothing", (_name, options, error) => {
    const doc = hub();
    expect(move(doc, options).error).toMatch(error);
    expect(doc).toEqual(hub());
  });

  it("refuses a chat that has items, a desk helper, another repo's role, and any live release", () => {
    const refused = (edit) => {
      const doc = hub();
      edit(doc);
      const before = structuredClone(doc);
      const { error } = move(doc);
      expect(doc).toEqual(before);
      return error;
    };
    const own = { items: [{ id: "i", number: 1, title: "Mine", comments: [] }] };
    expect(refused((doc) => (doc.workItems[NEW] = own))).toMatch(/Work Items of its own/);
    expect(refused((doc) => (doc.work[NEW] = { role: "helper", parent: "x" }))).toMatch(/helper/);
    expect(refused((doc) => (doc.work[NEW] = { app: "BizDev" }))).toMatch(/BizDev/);
    expect(refused((doc) => (doc.records = {}))).toMatch(/isn't a repo's recorded agent/);
    expect(refused((doc) => delete doc.workItems[OLD])).toMatch(/no Work Items/);
    for (const status of ["requested", "queued", "running"])
      expect(
        refused((doc) => doc.workItems[OLD].deploys.push({ id: "d53", number: 53, status })),
      ).toMatch(/Move the items once it has finished/);
  });
});

describe("who may move", () => {
  it("is Rigo or the chat that has the items now, never another or an unnamed one", () => {
    expect(moveSenderError({ rigo: true, sender: null, owner: OLD })).toBeNull();
    expect(moveSenderError({ rigo: false, sender: OLD, owner: OLD })).toBeNull();
    expect(moveSenderError({ rigo: false, sender: HELPER, owner: OLD })).toMatch(/only Rigo/);
    expect(moveSenderError({ rigo: false, sender: null, owner: OLD })).toMatch(/names no chat/);
  });
});

describe("the old chat afterwards", () => {
  it("resolves to the new chat with a notice, and can't change the items", () => {
    const doc = hub();
    expect(movedAway(doc, OLD)).toBeNull();
    expect(movedNotice(doc, OLD)).toBeNull();
    move(doc);
    expect(currentChat(doc, OLD)).toBe(NEW);
    expect(movedNotice(doc, OLD)).toContain(NEW);
    expect(movedNotice(doc, NEW)).toBeNull();
    expect(movedWriteError(doc, { from: OLD, owner: NEW })).toMatch(/moved to chat/);
    expect(movedWriteError(doc, { from: HELPER, owner: NEW })).toBeNull();
    expect(movedWriteError(doc, { from: NEW, owner: NEW })).toBeNull();
  });

  it("its helpers count as the new chat's, and what it did still reads as the dev thread's", () => {
    const reports = [
      {
        threads: [
          { id: HELPER, lineage: { parentThreadId: OLD }, delegatedFrom: { threadId: OLD } },
          { id: NEW, lineage: { parentThreadId: OLD } },
          { id: "thread:else", lineage: { parentThreadId: "thread:z" } },
        ],
      },
    ];
    const doc = hub();
    expect(withMovedParents(reports, doc)).toEqual(reports);
    move(doc);
    const [{ threads }] = withMovedParents(reports, doc);
    expect(threads[0]).toMatchObject({
      lineage: { parentThreadId: NEW },
      delegatedFrom: { threadId: NEW },
    });
    expect(threads[1].lineage.parentThreadId).toBeNull();
    expect(threads[2]).toBe(reports[0].threads[2]);
    const state = doc.workItems[NEW];
    expect(activityView(state, NEW)[0].kind).toBe("helper");
    expect(activityView(state, NEW, undefined, [OLD])[0].kind).toBe("dev");
  });
});

describe("undo", () => {
  it("puts every entry back exactly, and a second undo finds nothing", () => {
    const doc = hub();
    const { backup } = move(doc);
    expect(lastMoveTo(doc, NEW).id).toBe(backup.id);
    expect(undoMove(doc, JSON.parse(JSON.stringify(backup)), LATER)).toMatchObject({ to: OLD });
    doc.records[RECORD].updatedAt = undefined;
    expect(firstIds(doc)).toEqual(firstIds(hub()));
    expect(lastMoveTo(doc, NEW)).toBeNull();
    expect(lastMoveTo(doc, OLD)).toBeNull();
  });

  it("still works after the new chat only read its items and took its messages", () => {
    const doc = hub();
    const { backup } = move(doc);
    const state = doc.workItems[NEW];
    state.phoneWakes = [];
    state.agentSeen = 10;
    state.items[0].agentSeen = 10;
    state.items[0].pickedUpAt = LATER;
    state.activity.push({ at: LATER, by: "hub", op: "wake" });
    expect(undoMove(doc, backup, LATER).error).toBeUndefined();
    expect(firstIds(doc.workItems[OLD])).toEqual(hub().workItems[OLD]);
  });

  it.each([
    ["a new item", (s) => s.items.push({ id: "n", number: 190, title: "New", comments: [] })],
    ["a comment", (s) => s.items[0].comments.push({ id: "c2", text: "new" })],
    ["an answer", (s) => (s.generalAsks.comments[0].answer = "yes")],
    ["a release", (s) => s.batches.push({ id: "b53", number: 53 })],
    ["a mode change", (s) => (s.mode = "later")],
    ["anything Rigo did", (s) => (s.humanVersion += 1)],
  ])("is refused after %s, and loses nothing", (_name, edit) => {
    const doc = hub();
    const { backup } = move(doc);
    edit(doc.workItems[NEW]);
    const before = structuredClone(doc);
    expect(undoMove(doc, backup, LATER).error).toMatch(/Something new was written/);
    expect(doc).toEqual(before);
  });

  it("keeps what others changed since in the entries around the items", () => {
    const doc = hub();
    const { backup } = move(doc);
    doc.work[HELPER].on = "Building";
    doc.work[NEW].on = "Reading";
    doc.tickets.t1.state = "them";
    doc.people.rigo.pins.push({ environmentId: "e", threadId: "thread:pinned", at: LATER });
    doc.accountability.findings.push({ id: "f2", chat: "thread:z" });
    delete doc.rowSnoozes[`chat:${NEW}`];
    doc.records[RECORD].title = { text: "New title", by: "rigo", at: LATER };
    expect(undoMove(doc, backup, LATER).error).toBeUndefined();
    expect(doc.work[HELPER]).toMatchObject({ parent: OLD, on: "Building" });
    expect(doc.work[NEW]).toEqual({ on: "Reading" });
    expect(doc.tickets.t1).toMatchObject({ agent: OLD, state: "them" });
    expect(doc.people.rigo.pins.map((pin) => pin.threadId)).toEqual([OLD, "thread:pinned"]);
    expect(doc.accountability.findings.map((f) => f.chat)).toEqual([OLD, "thread:z"]);
    expect(doc.records[RECORD]).toMatchObject({
      title: { text: "New title" },
      chat: { threadId: OLD },
      machine: "envy",
    });
  });

  it("keeps messages sent since, and sends the old chat those it never saw", () => {
    const doc = hub();
    const { backup } = move(doc);
    const state = doc.workItems[NEW];
    // The moved message was delivered; another arrived after the move.
    state.phoneWakes = [{ id: "w2", text: "New message", at: LATER, mode: "queue" }];
    state.wake = { id: "w3", kind: "changes", at: LATER };
    expect(undoMove(doc, backup, LATER).error).toBeUndefined();
    expect(doc.workItems[OLD].phoneWakes.map(firstId)).toEqual(["w1", "w2"]);
    expect(firstId(doc.workItems[OLD].wake)).toBe("w3");
  });

  it("gives the new chat back only its own messages it hasn't collected", () => {
    const wake = (id) => ({ id, text: id, at: AT, mode: "queue" });
    const doc = hub();
    doc.workItems[NEW] = {
      items: [],
      nextNumber: 1,
      phoneWakes: [wake("n1"), wake("n2")],
      wake: { ...wake("n3"), kind: "changes" },
    };
    const { backup } = move(doc);
    const state = doc.workItems[NEW];
    expect(state.phoneWakes.map(firstId)).toEqual(expect.arrayContaining(["w1", "n1", "n2", "n3"]));
    state.phoneWakes = state.phoneWakes.filter((entry) => !["n1", "n3"].includes(entry.id));
    expect(undoMove(doc, backup, LATER).error).toBeUndefined();
    expect(doc.workItems[NEW].phoneWakes).toEqual([wake("n2")]);
    expect(doc.workItems[NEW].wake).toBeUndefined();
    expect(doc.workItems[OLD].phoneWakes.map(firstId)).toEqual(["w1"]);
  });

  it("a change wake not collected yet survives the next one, in both directions", () => {
    const changes = (id) => ({ id, text: id, at: AT, kind: "changes" });
    const doc = hub();
    doc.workItems[OLD].wake = changes("before");
    const { backup } = move(doc);
    const state = doc.workItems[NEW];
    expect(state.wake).toBeUndefined();
    expect(state.phoneWakes.map(firstId)).toContain("before");
    state.wake = changes("after");
    expect(undoMove(doc, backup, LATER).error).toBeUndefined();
    const back = doc.workItems[OLD];
    expect([...back.phoneWakes, back.wake].map(firstId).toSorted()).toEqual([
      "after",
      "before",
      "w1",
    ]);
  });

  it("a notice brought back by undo survives the next change on the old chat", () => {
    const doc = hub();
    doc.workItems[OLD].wake = { id: "before", text: "before", at: AT, kind: "changes", version: 1 };
    undoMove(doc, move(doc).backup, LATER);
    const { state } = changeItems(
      doc.workItems[OLD],
      { op: "create", title: "Later item" },
      { at: LATER, by: "Rigo", id: "later" },
    );
    const next = planWake({ ...state, mode: "realtime" }, OLD, "2026-12-16T12:00:00.000Z");
    expect(next.wake.text).toContain("Later item");
    expect(next.phoneWakes.map(firstId)).toContain("before");
  });

  it("a pending deploy or reminder stays replaceable: it never joins the kept messages", () => {
    const doc = hub();
    doc.workItems[OLD].wake = { id: "deploy", text: "Deploy now", at: AT, mode: "steer" };
    const { backup } = move(doc);
    const state = doc.workItems[NEW];
    expect(firstId(state.wake)).toBe("deploy");
    expect(state.phoneWakes.map(firstId)).not.toContain("deploy");
    state.wake = { id: "next", text: "next", at: LATER, kind: "changes" };
    undoMove(doc, backup, LATER);
    expect(firstId(doc.workItems[OLD].wake)).toBe("next");
    expect(doc.workItems[OLD].phoneWakes.map(firstId)).toEqual(["w1"]);
  });

  it("a late acknowledgment from one machine never removes the other chat's copy", () => {
    const ids = (chat) => (chat?.phoneWakes ?? []).map((wake) => wake.id);
    const doc = hub();
    const first = ids(doc.workItems[OLD]);
    const { backup } = move(doc);
    const second = ids(doc.workItems[NEW]);
    expect(second.filter((id) => first.includes(id))).toEqual([]);
    undoMove(doc, backup, LATER);
    const third = ids(doc.workItems[OLD]);
    expect(third.map((id) => id.split("~")[0])).toEqual(["w1"]);
    expect(third.filter((id) => first.includes(id) || second.includes(id))).toEqual([]);
  });

  it("brings back rows as they are now, and what was handed to the new chat since", () => {
    const doc = hub();
    const { backup } = move(doc);
    delete doc.computerReminders[`${NEW}:wi_188`];
    doc.rowSnoozes[`chat:${NEW}`].until = "2026-12-20T10:00:00.000Z";
    doc.backlog.late = { id: "late", queuedFor: { threadId: NEW, at: LATER } };
    doc.work["thread:late-helper"] = { role: "helper", parent: NEW, updatedAt: LATER };
    doc.work["thread:early-child"] = {
      role: "helper",
      parent: NEW,
      updatedAt: "2026-12-15T10:00Z",
    };
    expect(undoMove(doc, backup, LATER).error).toBeUndefined();
    expect(doc.computerReminders).toEqual({});
    expect(doc.rowSnoozes).toEqual({
      [`chat:${OLD}`]: { until: "2026-12-20T10:00:00.000Z", at: AT },
    });
    expect(doc.backlog.late.queuedFor.threadId).toBe(OLD);
    expect(doc.work["thread:late-helper"].parent).toBe(OLD);
    expect(doc.work["thread:early-child"].parent).toBe(NEW);
  });

  it("a write still on its way when the items move or come back is not saved", () => {
    const doc = hub();
    const write = (owner) => movedMeanwhile(doc, { owner, recordId: RECORD });
    expect(write(OLD)).toBeNull();
    const { backup } = move(doc);
    expect(write(OLD)).toMatch(/just moved/);
    expect(movedMeanwhile(doc, { owner: OLD, recordId: null })).toMatch(/just moved/);
    expect(write(NEW)).toBeNull();
    undoMove(doc, backup, LATER);
    expect(write(NEW)).toMatch(/just moved/);
    expect(write(OLD)).toBeNull();
  });

  it("is refused once the items moved on, and moving back by hand works", () => {
    const doc = hub();
    const { backup } = move(doc);
    const back = moveItems(
      doc,
      {
        from: NEW,
        to: OLD,
        target: { ...TARGET, machine: "envy", environmentId: "env-old" },
        id: "ba9876543210",
        by: NEW,
      },
      LATER,
    );
    expect(back.error).toBeUndefined();
    expect(undoMove(doc, backup, LATER).error).toMatch(/moved again/);
    expect(currentChat(doc, NEW)).toBe(OLD);
    expect(doc.workItems[OLD].items).toEqual(hub().workItems[OLD].items);
    expect(movedWriteError(doc, { from: OLD, owner: OLD })).toBeNull();
  });
});
