import { describe, expect, it } from "vite-plus/test";

import { hubKeys, keyForPath, keysFor, parseHubChange } from "./hubKeys";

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

  it("a chat's state re-reads the views that show running helpers", () => {
    expect(keysFor({ resource: "status" })).toEqual([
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
    });
    expect(parseHubChange({ id: "x" })).toBeNull();
    expect(parseHubChange("item")).toBeNull();
  });
});
