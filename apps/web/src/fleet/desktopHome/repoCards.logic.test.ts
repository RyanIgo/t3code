import { describe, expect, it } from "vite-plus/test";

import { parseItemsMeta, parseWorkItems } from "../workItems/workItems";
import { type CardInput, cardStatus, cardSummary, lastActive } from "./repoCards.logic";
import { agentGlance } from "./repoGlance.logic";

const NOW = new Date("2026-12-14T15:30:00Z");

const raw = (over: Record<string, unknown>) => ({
  id: "a",
  number: 1,
  type: "feature",
  title: "t",
  status: "agent",
  updatedAt: "2026-12-14T10:00:00Z",
  comments: [],
  summary: {},
  ...over,
});

const glanceOf = (items: ReadonlyArray<Record<string, unknown>>) =>
  agentGlance(parseWorkItems({ items }), parseItemsMeta({}), NOW);

const input = (over: Partial<CardInput> = {}): CardInput => ({
  chatState: "idle",
  waitingFor: null,
  on: null,
  next: null,
  ask: null,
  ticketState: null,
  ticketIssue: null,
  glance: null,
  ...over,
});

const card = (over: Partial<CardInput>) => {
  const status = cardStatus(input(over));
  return [status, cardSummary(input(over), status)];
};

describe("repo cards", () => {
  it("says Waiting on you for an item's question, in its own words", () => {
    const glance = glanceOf([
      raw({
        id: "q",
        number: 4,
        title: "Cache leveling sheet",
        status: "waiting",
        summary: { needsYou: true, move: "you" },
        blocked: { kind: "question", text: "Cache it for 5 minutes?", at: "2026-12-14T14:00:00Z" },
      }),
      raw({ id: "t", number: 2, status: "test", summary: { needsYou: true, toTest: 1 } }),
    ]);
    expect(card({ glance })).toEqual(["you", "#4 Cache leveling sheet: Cache it for 5 minutes?"]);
  });

  it("says Ready to test when only checks wait on Rigo", () => {
    const glance = glanceOf([
      raw({
        id: "t",
        number: 2,
        title: "Totals leave alternates out",
        status: "test",
        summary: { needsYou: true, toTest: 2, move: "test" },
      }),
    ]);
    expect(card({ glance, chatState: "working" })).toEqual([
      "test",
      "2 checks ready on the preview: #2 Totals leave alternates out",
    ]);
  });

  it("says Working on feedback with what it is on, and Idle with nothing open", () => {
    expect(card({ chatState: "working", on: "Bid grid filters" })).toEqual([
      "working",
      "Bid grid filters",
    ]);
    expect(card({ next: "Nightly checks" })).toEqual(["idle", "Nightly checks"]);
    expect(card({})).toEqual(["idle", "Nothing for you."]);
  });

  it("takes a ticket's own state and issue when its chat says nothing", () => {
    expect(card({ chatState: null, ticketState: "you", waitingFor: "a yes/no" })).toEqual([
      "you",
      "a yes/no",
    ]);
    expect(
      card({ chatState: null, ticketState: "working", ticketIssue: "Export drops alternates" }),
    ).toEqual(["working", "Export drops alternates"]);
  });

  it("is last active at the newest item change or ticket time", () => {
    expect(
      lastActive(
        [{ updatedAt: "2026-12-14T10:00:00Z" }, { updatedAt: "2026-12-14T12:00:00Z" }],
        ["2026-12-14T11:00:00Z", null, "bad"],
      ),
    ).toBe("2026-12-14T12:00:00Z");
    expect(lastActive([], [null])).toBeNull();
  });
});
