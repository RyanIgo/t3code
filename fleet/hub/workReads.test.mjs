import { describe, expect, it } from "vite-plus/test";

import { workReadError, workReadView } from "./workReads.mjs";

const OWN = "thread:helper-0173";
const LEAD = "thread:lead-0173";
const doc = {
  work: {
    [OWN]: { role: "helper", parent: LEAD, on: "P8", items: [] },
    [LEAD]: { role: "developer", app: "demo", on: "secret plan", items: [{ id: 1 }] },
  },
  backlog: { big: true },
};

describe("workReadView", () => {
  it("gives the chat's own entry and only its parent's role and app", () => {
    expect(workReadView(doc, OWN)).toEqual({
      thread: OWN,
      work: doc.work[OWN],
      parent: { thread: LEAD, role: "developer", app: "demo" },
    });
  });

  it("is null for a chat with no entry, or a parent that has none", () => {
    expect(workReadView(doc, "thread:nobody")).toEqual({
      thread: "thread:nobody",
      work: null,
      parent: null,
    });
    expect(workReadView({ work: { [OWN]: { parent: "thread:gone" } } }, OWN).parent).toBeNull();
    expect(workReadView({}, OWN).work).toBeNull();
  });
});

describe("workReadError", () => {
  it("lets a chat read its own entry and Rigo read any", () => {
    expect(workReadError({ thread: OWN, sender: OWN })).toBeNull();
    expect(workReadError({ thread: LEAD, sender: null, rigo: true })).toBeNull();
  });

  it("refuses another chat's entry while the who-may rules are on", () => {
    expect(workReadError({ thread: LEAD, sender: OWN })).toMatch(/only its own entry/);
    expect(workReadError({ thread: LEAD, sender: null })).toMatch(/only its own entry/);
    expect(workReadError({ thread: LEAD, sender: OWN, rules: false })).toBeNull();
  });
});
