// a chat's small actions on its own work entry carry today's notes checks.
import { describe, expect, it } from "vite-plus/test";

import { applyWorkAction, parseWorkAction, workActionError } from "./workActions.mjs";

const OWN = "thread:helper-chat-0002";
const OTHER = "thread:dev-thread-0001";
const check = (body, context) =>
  workActionError(parseWorkAction(body).action, { thread: OWN, sender: OWN, ...context });

describe("#170: work actions", () => {
  it("reads role and set actions, and refuses other shapes", () => {
    expect(parseWorkAction({ op: "role", role: "helper", parent: OTHER }).action).toEqual({
      op: "role",
      role: "helper",
      app: null,
      parent: OTHER,
    });
    expect(parseWorkAction({ op: "set", field: "on", value: "  P5  " }).action).toEqual({
      op: "set",
      field: "on",
      value: "P5",
    });
    expect(parseWorkAction({ op: "set", field: "on", value: "off" }).action.value).toBe("off");
    expect(parseWorkAction({ op: "role", role: "today" }).error).toMatch(/role must be/);
    expect(parseWorkAction({ op: "role", role: "helper", parent: "x" }).error).toMatch(/parent/);
    expect(parseWorkAction({ op: "set", field: "next", value: "x" }).error).toMatch(/field/);
    expect(parseWorkAction({ op: "set", field: "on", value: 3 }).error).toMatch(/value/);
    expect(parseWorkAction({ op: "items" }).error).toMatch(/op must be/);
    expect(parseWorkAction(null).error).toBeTruthy();
  });

  it("lets a chat set its own role and card line", () => {
    expect(check({ op: "role", role: "helper", parent: OTHER })).toBeNull();
    expect(check({ op: "set", field: "on", value: "P5" })).toBeNull();
  });

  it("refuses another chat's entry", () => {
    expect(check({ op: "role", role: "helper" }, { sender: OTHER })).toMatch(/only its own entry/);
    expect(check({ op: "set", field: "on", value: "x" }, { sender: null })).toMatch(
      /only its own entry/,
    );
  });

  it("refuses the auditor role", () => {
    expect(check({ op: "role", role: "auditor" })).toMatch(/Rigo sets the auditor/);
  });

  it("refuses a waiting line with a value, and clears one", () => {
    expect(check({ op: "set", field: "waiting", value: "your call" })).toMatch(
      /"waiting on you" line is retired/,
    );
    expect(check({ op: "set", field: "waiting", value: null })).toBeNull();
  });

  it("refuses an ask line with a value, and clears one", () => {
    expect(check({ op: "set", field: "ask", value: "Should I?" })).toMatch(/goes on his list/);
    expect(check({ op: "set", field: "ask", value: "" })).toBeNull();
  });

  it("keeps the retired lines refused with the who-may rules off; Rigo is never refused", () => {
    expect(check({ op: "set", field: "waiting", value: "x" }, { rules: false })).toMatch(/retired/);
    expect(check({ op: "role", role: "auditor" }, { rules: false, sender: OTHER })).toBeNull();
    expect(check({ op: "role", role: "auditor" }, { rigo: true, sender: null })).toBeNull();
  });

  it("applies a role and a field as desk.mjs's whole-notes save did", () => {
    const doc = { work: { [OWN]: { items: [], next: null, on: "old" } } };
    applyWorkAction(doc, OWN, { op: "role", role: "helper", app: null, parent: OTHER }, "T1");
    expect(doc.work[OWN]).toEqual({
      items: [],
      next: null,
      on: "old",
      role: "helper",
      parent: OTHER,
      updatedAt: "T1",
    });
    applyWorkAction(doc, OWN, { op: "set", field: "waiting", value: null }, "T2");
    applyWorkAction(doc, OWN, { op: "set", field: "on", value: null }, "T2");
    expect(doc.work[OWN]).toMatchObject({ waitingOnRigo: null, on: null, updatedAt: "T2" });
    const empty = {};
    applyWorkAction(empty, OWN, { op: "set", field: "on", value: "x" }, "T3");
    expect(empty.work[OWN]).toEqual({ items: [], on: "x", updatedAt: "T3" });
  });
});
