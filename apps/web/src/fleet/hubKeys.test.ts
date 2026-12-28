import { describe, expect, it } from "vite-plus/test";

import {
  burstOf,
  burstTouchesChat,
  hubKeys,
  keyForPath,
  keysFor,
  keysForBurst,
  parseHubChange,
} from "./hubKeys";

describe("keyForPath", () => {
  it("gives each hub screen its key", () => {
    expect(keyForPath("/fleet/needs")).toEqual(["hub", "needs"]);
    expect(keyForPath("/fleet/items-home")).toEqual(["hub", "items-home"]);
    expect(keyForPath("/fleet/projects")).toEqual(["hub", "projects"]);
    expect(keyForPath("/fleet/projects/cfe%20drawings")).toEqual([
      "hub",
      "project",
      "cfe drawings",
    ]);
    expect(keyForPath("/fleet/projects/precon/tickets")).toEqual(["hub", "tickets", "precon"]);
    expect(keyForPath("/fleet/workitems/t-1")).toEqual(["hub", "workitems", "t-1"]);
    expect(keyForPath("/fleet/chat-artifacts?thread=t-1")).toEqual([
      "hub",
      "chat-artifacts",
      "t-1",
    ]);
    expect(keyForPath("/fleet/whoami")).toEqual(["hub", "whoami"]);
    expect(keyForPath("/fleet/status")).toEqual(["hub", "status"]);
  });

  it("keeps a path with no screen key apart from the others", () => {
    expect(keyForPath("/fleet/signin")).toEqual(["hub", "path", "/fleet/signin"]);
  });
});

describe("keysFor", () => {
  it("an item, comment or chat change re-reads that chat's Work Items and the cross-chat views", () => {
    for (const resource of ["item", "comment", "chat"]) {
      expect(keysFor({ resource, thread: "T" })).toEqual([
        ["hub", "workitems", "T"],
        hubKeys.needs,
        hubKeys.itemsHome,
        hubKeys.sidebar,
        hubKeys.home,
      ]);
    }
  });

  it("a repo page entry re-reads that repo's page, the repo lists and tickets", () => {
    expect(keysFor({ resource: "entry", id: "backlog/precon", app: "precon" })).toEqual([
      ["hub", "project", "precon"],
      hubKeys.projects,
      ["hub", "tickets"],
      hubKeys.home,
    ]);
  });

  it("a work entry re-reads the sidebar, Needs you and that chat's Work Items", () => {
    expect(keysFor({ resource: "entry", id: "work/T9" })).toEqual([
      hubKeys.sidebar,
      hubKeys.needs,
      ["hub", "workitems", "T9"],
    ]);
  });

  it("records, pins and reminders re-read only their views", () => {
    expect(keysFor({ resource: "entry", id: "records/x", app: "ops" })).toEqual([
      ["hub", "records"],
      ["hub", "project", "ops"],
    ]);
    for (const section of ["pins", "asksReminded", "phoneSnoozes", "computerReminders"]) {
      expect(keysFor({ resource: "entry", id: section })).toEqual([hubKeys.pins, hubKeys.needs]);
    }
  });

  it("a chat's state re-reads the views that show running helpers, and its pages and doc", () => {
    expect(keysFor({ resource: "status" })).toEqual([
      ["hub", "chat-artifacts"],
      hubKeys.sidebar,
      hubKeys.needs,
      ["hub", "workitems"],
      hubKeys.itemsHome,
      hubKeys.home,
      hubKeys.status,
    ]);
  });

  it("a notes save or anything unknown re-reads every hub view", () => {
    expect(keysFor({ resource: "desknotes" })).toEqual([["hub"]]);
    expect(keysFor({ resource: "entry", id: "somethingNew/1" })).toEqual([["hub"]]);
  });
});

describe("parseHubChange", () => {
  it("reads a changes event and rejects anything else", () => {
    expect(parseHubChange({ rev: 4, resource: "item", id: "i1", op: "put", thread: "T" })).toEqual({
      resource: "item",
      id: "i1",
      op: "put",
      thread: "T",
      app: undefined,
      rev: 4,
    });
    expect(parseHubChange({ id: "x" })).toBeNull();
    expect(parseHubChange("item")).toBeNull();
  });
});

describe("#175 bursts", () => {
  const save = [
    { topic: "desknotes", data: { version: 5 } },
    { topic: "changes", data: { resource: "chat", id: "T", op: "upsert", thread: "T", rev: 5 } },
    { topic: "status", data: { cause: "save", rev: 5 } },
  ] as const;

  it("reads a save by its rows: its desknotes and status events add nothing", () => {
    const burst = burstOf(save);
    expect(burst).toMatchObject({ everything: false, status: false });
    expect(burst.changes).toEqual([
      { resource: "chat", id: "T", op: "upsert", thread: "T", app: undefined, rev: 5 },
    ]);
    expect(keysForBurst(burst)).toEqual(keysFor({ resource: "chat", thread: "T" }));
  });

  it("re-reads everything on a reconnect, a resync, or a save with no rows", () => {
    expect(burstOf([{ topic: "hello" }]).everything).toBe(true);
    expect(
      burstOf([{ topic: "changes", data: { resource: "all", op: "resync", rev: 9 } }]).everything,
    ).toBe(true);
    expect(burstOf([{ topic: "desknotes", data: { version: 6 } }]).everything).toBe(true);
    expect(burstOf([{ topic: "desknotes", data: {} }]).everything).toBe(true);
    expect(keysForBurst(burstOf([{ topic: "hello" }]))).toEqual([["hub"]]);
  });

  it("keeps a machine's state change (a status not from a save)", () => {
    const burst = burstOf([{ topic: "status", data: {} }]);
    expect(burst).toMatchObject({ everything: false, status: true });
    expect(keysForBurst(burst)).toEqual(keysFor({ resource: "status" }));
  });

  it("tells a chat's list whether the burst is about it", () => {
    const burst = burstOf(save);
    expect(burstTouchesChat(burst, "T", null, null)).toBe(true);
    expect(burstTouchesChat(burst, "OTHER", null, null)).toBe(false);
    // Its own read already carries version 5.
    expect(burstTouchesChat(burst, "T", null, 5)).toBe(false);
    expect(burstTouchesChat(burst, "T", null, 4)).toBe(true);
    const page = burstOf([
      { topic: "changes", data: { resource: "entry", id: "pages/precon", app: "precon", rev: 7 } },
    ]);
    expect(burstTouchesChat(page, "T", "precon", null)).toBe(true);
    expect(burstTouchesChat(page, "T", "ops", null)).toBe(false);
    const work = burstOf([
      { topic: "changes", data: { resource: "entry", id: "work/T", thread: "T", rev: 8 } },
    ]);
    expect(burstTouchesChat(work, "T", null, null)).toBe(true);
    expect(burstTouchesChat(burstOf([{ topic: "hello" }]), "OTHER", null, 99)).toBe(true);
  });
});
