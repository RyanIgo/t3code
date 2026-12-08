import { describe, expect, it } from "vite-plus/test";

import { actionLabel, readSteer, sentences, type SteerContext } from "./steer";

const context: SteerContext = {
  backlog: [
    { id: "b1", title: "Leveling export shows alternates", lane: "now", agent: "developer" },
    { id: "b2", title: "Vendor history tab on each bidder", lane: "next", agent: null },
    { id: "b3", title: "Compare two drawing issues side by side", lane: "next", agent: null },
    { id: "b4", title: "Bid round picker defaults to newest", lane: "now", agent: null },
    { id: "b5", title: "Old export bug", lane: "done", agent: null },
  ],
  items: [{ threadId: "t-dev", id: "i41", number: 41, title: "Leveling export with alternates" }],
  agents: [
    { role: "frontend", name: "Front-end developer", threadId: "t-fe" },
    { role: "developer", name: "Developer agent", threadId: "t-dev" },
    { role: "maintenance", name: "Maintenance agent", threadId: null },
  ],
  fallback: { threadId: "t-dev", name: "Developer agent" },
};

describe("Steer (#8)", () => {
  it("reads the mockup's three directions", () => {
    const actions = readSteer(
      "Vendor history next. Park the drawing compare until after the Union County launch. Front-end, the colour key is fine, ship it.",
      context,
    );
    expect(actions).toEqual([
      {
        kind: "now",
        backlogId: "b2",
        title: "Vendor history tab on each bidder",
        tell: { threadId: "t-dev", name: "Developer agent" },
      },
      {
        kind: "park",
        target: { backlogId: "b3" },
        title: "Compare two drawing issues side by side",
        reason: "until after the Union County launch",
      },
      {
        kind: "message",
        threadId: "t-fe",
        name: "Front-end developer",
        text: "the colour key is fine, ship it",
      },
    ]);
    expect(actionLabel(actions[0]!)).toEqual({
      verb: "Move to Now",
      what: "Vendor history tab on each bidder · tell the Developer agent it's next",
    });
  });

  it("finds a chat's item by number and parks it with a reason", () => {
    expect(readSteer("Park #41 for now", context)).toEqual([
      {
        kind: "park",
        target: { threadId: "t-dev", itemId: "i41", number: 41 },
        title: "Leveling export with alternates",
        reason: "for now",
      },
    ]);
  });

  it("hands a backlog item to an agent", () => {
    expect(readSteer("Give the bid round picker to the front-end.", context)).toEqual([
      {
        kind: "assign",
        backlogId: "b4",
        title: "Bid round picker defaults to newest",
        role: "frontend",
        name: "Front-end developer",
      },
    ]);
  });

  it("anything it can't place is a note to the fallback agent, joined in a row", () => {
    expect(readSteer("Looks good overall. Check the colours on mobile", context)).toEqual([
      {
        kind: "message",
        threadId: "t-dev",
        name: "Developer agent",
        text: "Looks good overall. Check the colours on mobile",
      },
    ]);
  });

  it("an agent with no chat, or no fallback, puts it on the backlog", () => {
    expect(readSteer("Maintenance: bump Node to 22", context)).toEqual([
      { kind: "backlog", text: "bump Node to 22" },
    ]);
    expect(readSteer("Something new", { ...context, fallback: null })).toEqual([
      { kind: "backlog", text: "Something new" },
    ]);
    expect(readSteer("Idea: dark export button", context)).toEqual([
      { kind: "backlog", text: "dark export button" },
    ]);
  });

  it("doesn't match a done item or a single common word", () => {
    const actions = readSteer("Export next", context);
    // "export" alone is shared by two titles and short: not sure enough; becomes a note.
    expect(actions[0]?.kind).toBe("message");
  });

  it("splits sentences and clauses", () => {
    expect(sentences("One. Two!  Three; four\nfive?")).toEqual(["One", "Two", "Three", "four five"]);
  });
});
