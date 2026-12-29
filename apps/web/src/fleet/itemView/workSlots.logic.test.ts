import { describe, expect, it } from "vite-plus/test";

import { parseChatArtifacts } from "../artifacts/chatArtifacts.logic";
import { parseWorkItems, type WorkItem } from "../workItems/workItems";
import {
  charterLine,
  charterOf,
  crewOf,
  crewSummary,
  defaultPlace,
  milestoneName,
  milestoneRows,
  pagesLine,
  pagesOf,
  sideArtifacts,
  withoutOwnPlace,
  workingHelper,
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

describe("milestoneRows", () => {
  it("labels a plan row the hub left unlabelled from its Work Item's title", () => {
    const bare = parseChatArtifacts({
      charters: [
        {
          number: 226,
          title: "Rework the feedback cycle",
          status: "in-progress",
          milestones: [
            { title: "Templates", number: 228, state: "done" },
            { title: "One work screen", number: 230, state: "in-progress" },
          ],
        },
      ],
    });
    const found = charterOf(item(), bare)!;
    const rows = milestoneRows(found, [{ number: 228, title: "M1 Charter and plan templates" }]);
    expect(rows.map((row) => row.label)).toEqual(["M1", null]);
    expect(charterLine(found, item(), rows)).toBe("M3 of 2 · M1 done");
  });

  it("#240: lists milestones by number, M12a before M12b, unlabelled rows last", () => {
    const plan = parseChatArtifacts({
      charters: [
        {
          number: 226,
          title: "Rework the feedback cycle",
          status: "in-progress",
          milestones: [
            { label: "M4", title: "Four", number: 230, state: "done" },
            { label: "M6", title: "Six", number: 232, state: "in-progress" },
            { label: "M5", title: "Five", number: 231, state: "done" },
            { title: "Loose end", number: 250, state: "planned" },
            { label: "M10", title: "Ten", number: 237, state: "planned" },
            { title: "Phone", number: 240, state: "planned" },
            { label: "M7", title: "Seven", number: 236, state: "planned" },
            { title: "Work Items list", number: 244, state: "planned" },
          ],
        },
      ],
    });
    const found = charterOf(item(), plan)!;
    const titles = [
      { number: 240, title: "M12e Phone: filters wrap" },
      { number: 244, title: "M12a Work Items list and item" },
    ];
    expect(milestoneRows(found, titles, true).map((row) => row.label)).toEqual([
      "M4",
      "M5",
      "M6",
      "M7",
      "M10",
      "M12a",
      "M12e",
      null,
    ]);
    // Without the flag the plan's order and labels stand.
    expect(milestoneRows(found, titles).map((row) => row.label)).toEqual([
      "M4",
      "M6",
      "M5",
      null,
      "M10",
      null,
      "M7",
      null,
    ]);
  });
});

describe("pagesOf", () => {
  const doc = "https://claude.ai/artifact/FcJopJDXPso3VkC8QebAxD#ff198941-df00";
  const review = (id: string, link: string, doneAt: string | null) => ({
    id,
    kind: "review",
    by: "agent",
    at: "2026-12-27T10:00:00.000Z",
    text: `Mark the sketch ${link}`,
    review: "mockup",
    link,
    doneAt,
  });

  it("lists the item's doc, its sketch reviews by round, then the charter's page and linked pages", () => {
    const sketch = "https://t3-hub.tail0392d7.ts.net/a/fa6c7cd8c238";
    const it = item({
      link: doc,
      comments: [review("r1", sketch, "2026-12-27T11:00:00.000Z"), review("r2", sketch, null)],
    });
    const pages = pagesOf(it, artifacts, charterOf(it, artifacts), { link: doc });
    expect(pages.map((page) => [page.title, page.note])).toEqual([
      ["Charter and plan doc", null],
      ["Sketch round 2", "to mark"],
      ["Charter: Rework the feedback cycle", "In progress"],
      ["Sketch: one work screen", "For review"],
    ]);
    expect(pagesLine(pages)).toBe(
      "Charter and plan doc · Sketch round 2 · Charter · 2 waiting on you",
    );
  });

  it("shows a marked review as marked", () => {
    const it = item({
      comments: [review("r1", "https://h/a/fa6c7cd8c238", "2026-12-27T11:00:00Z")],
    });
    expect(pagesOf(it, { charters: [], artifacts: [] }, null)).toMatchObject([
      { title: "Sketch round 1", note: "marked", tone: "ok" },
    ]);
  });

  it("names a charter's own page by the charter when the item links it", () => {
    const own = { charters: artifacts.charters, artifacts: [] };
    const it = item({
      number: 226,
      details: "CHARTER (feature): pilot",
      link: "https://h/a/aaaaaaaaaaaa",
    });
    expect(pagesOf(it, own, null)[0]?.title).toBe("Charter: Rework the feedback cycle");
  });

  it("reads None yet with nothing linked", () => {
    expect(pagesLine(pagesOf(item({ number: 5, details: null }), artifacts, null))).toBe(
      "None yet",
    );
  });
});

describe("withoutOwnPlace", () => {
  const where =
    "Where it sits: Charter #226 Rework the feedback cycle › M3 › #230 M3 One work screen";
  it("drops the hub's place line when it names this item, and keeps the rest", () => {
    expect(withoutOwnPlace([where, "Plan approved"], { number: 230 })).toEqual(["Plan approved"]);
  });

  it("keeps a place line about another item, even one naming this number as its charter", () => {
    expect(withoutOwnPlace([where], { number: 226 })).toEqual([where]);
    expect(withoutOwnPlace([where], { number: 23 })).toEqual([where]);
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

  it("#244 names a helper only while it works on this item", () => {
    expect(workingHelper(item(), crew)?.thread).toBe("t1");
    expect(workingHelper(item({ number: 9 }), crew)).toBeNull();
    expect(workingHelper(item(), [{ ...crew[0]!, state: "waiting" }])).toBeNull();
  });
});

describe("defaultPlace", () => {
  it("opens hub pages in the Work Item panel and other sites in the browser panel", () => {
    expect(defaultPlace("/a/fa6c7cd8c238")).toBe("panel");
    expect(defaultPlace("https://t3-hub.example/a/fa6c7cd8c238")).toBe("panel");
    expect(defaultPlace("https://claude.ai/artifact/FcJopJDXPso3VkC8QebAxD")).toBe("browser");
    expect(defaultPlace("https://example.com/report")).toBe("browser");
  });
});

describe("sideArtifacts", () => {
  const doc = "https://claude.ai/artifact/FcJopJDXPso3VkC8QebAxD#ff198941-df00";
  const sketch = "https://hub.example/a/dddddddddddd";
  const charterItem = item({
    id: "c226",
    number: 226,
    title: "Rework the feedback cycle",
    details: "CHARTER (feature)",
    link: doc,
  });
  const open = item({
    link: doc,
    comments: [
      {
        id: "r1",
        kind: "review",
        by: "agent",
        at: "2026-12-27T10:00:00.000Z",
        text: "Mark it",
        review: "mockup",
        link: sketch,
        doneAt: null,
      },
    ],
  });

  it("lists only the open item's own pages: the chat's doc button holds the charter (#237)", () => {
    const groups = sideArtifacts(artifacts, [charterItem, open], open);
    expect(groups.map((group) => group.heading)).toEqual(["#230 M3 One work screen"]);
    expect(sideArtifacts(artifacts, [charterItem], null)).toEqual([]);
    expect(sideArtifacts({ charters: [], artifacts: [] }, [open], null)).toEqual([]);
  });
});
