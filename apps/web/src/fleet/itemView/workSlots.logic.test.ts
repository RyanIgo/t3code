import { describe, expect, it } from "vite-plus/test";

import { parseChatArtifacts } from "../artifacts/chatArtifacts.logic";
import { parseWorkItems, type WorkItem } from "../workItems/workItems";
import {
  charterLine,
  charterOf,
  crewOf,
  crewSummary,
  milestoneName,
  pagesLine,
  pagesOf,
} from "./workSlots.logic";

const item = (over: Record<string, unknown> = {}): WorkItem =>
  parseWorkItems({
    items: [
      {
        id: "i230",
        number: 230,
        type: "feature",
        title: "M3 One work screen",
        status: "agent",
        details: "Charter: #226. Pilot plan M3.",
        comments: [],
        ...over,
      },
    ],
  })[0]!;

const artifacts = parseChatArtifacts({
  charters: [
    {
      number: 226,
      title: "Rework the feedback cycle",
      status: "in-progress",
      page: "aaaaaaaaaaaa",
      milestones: [
        { label: "M1", title: "Templates", number: 228, state: "done" },
        { label: "M2", title: "Context", number: 229, state: "in-progress" },
        { label: "M3", title: "One work screen", number: 230, state: "in-progress" },
        { label: "M4", title: "Check-ins", number: 231, state: "planned" },
      ],
    },
  ],
  artifacts: [
    { id: "aaaaaaaaaaaa", title: "Charter page", group: "long", status: "reviewed", items: [226] },
    {
      id: "bbbbbbbbbbbb",
      title: "Sketch: one work screen",
      group: "short",
      status: "for-review",
      items: [230],
    },
    { id: "cccccccccccc", title: "Another job", group: "short", status: "draft", items: [12] },
  ],
});

describe("charterOf", () => {
  it("finds the charter the item's details name, and its place", () => {
    const found = charterOf(item(), artifacts);
    expect(found?.charter.number).toBe(226);
    expect(found && milestoneName(found)).toBe("M3 of 4");
  });

  it("finds it by the charter's milestone list when the details don't name it", () => {
    expect(charterOf(item({ details: null }), artifacts)?.label).toBe("M3");
  });

  it("is null for an item on no charter, and for the charter itself", () => {
    expect(charterOf(item({ number: 5, details: null }), artifacts)).toBeNull();
    expect(charterOf(item({ number: 226, details: "Charter: #226" }), artifacts)).toBeNull();
  });
});

describe("charterLine", () => {
  it("names its place and the other started milestones, not planned ones", () => {
    expect(charterLine(charterOf(item(), artifacts), item())).toBe(
      "M3 of 4 · M1 done · M2 in progress",
    );
  });

  it("says so when the item is on no charter", () => {
    expect(charterLine(null, item())).toBe("Not part of a charter");
  });
});

describe("pagesOf", () => {
  it("lists the charter's page once, then pages linking the item or its charter", () => {
    const pages = pagesOf(item(), artifacts, charterOf(item(), artifacts));
    expect(pages.map((page) => page.id)).toEqual(["aaaaaaaaaaaa", "bbbbbbbbbbbb"]);
    expect(pagesLine(pages)).toBe("Charter · Sketch · 1 for review");
  });

  it("reads None yet with no pages", () => {
    expect(pagesLine(pagesOf(item({ number: 5, details: null }), artifacts, null))).toBe(
      "None yet",
    );
  });
});

describe("crew", () => {
  const crew = [
    { thread: "t2", kind: "helper", item: 231, on: "Check-ins", state: "working" },
    { thread: "t1", kind: "helper", item: 230, on: "Building the screen", state: "working" },
  ];

  it("puts this item's helpers first", () => {
    expect(crewOf(item(), crew).map((member) => member.thread)).toEqual(["t1", "t2"]);
  });

  it("counts only this item's helpers in the line", () => {
    expect(crewSummary("Dev platform", item(), crew)).toBe("Dev platform · 1 helper working");
    expect(crewSummary(null, item({ number: 9 }), crew)).toBe("no helper on it");
  });
});
