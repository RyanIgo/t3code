import { describe, expect, it } from "vite-plus/test";

import { parseChatArtifacts, type CharterSet, type ChatDoc } from "./chatArtifacts.logic";
import {
  docButtonLabel,
  docChanged,
  markRead,
  openingTab,
  PAGES_TAB,
  parseDocSeen,
  unseenTabs,
} from "./chatDoc.logic";

const doc: ChatDoc = {
  id: "aaaaaaaaaaaa",
  title: "Dev platform charter",
  version: 5,
  tabs: [
    { key: "charter", title: "Charter", version: 1 },
    { key: "plan", title: "Plan", version: 5 },
    { key: "sketches", title: "Sketches", version: 3 },
  ],
};

describe("the chat's doc button (#237)", () => {
  it("shows a dot until the doc is first opened here, then none", () => {
    expect(docChanged(doc, null)).toBe(true);
    expect(unseenTabs(doc, null).size).toBe(0);
    const seen = markRead(doc, null, "charter");
    expect(docChanged(doc, seen)).toBe(false);
    expect(unseenTabs(doc, seen).size).toBe(0);
  });

  it("marks the tabs an agent changed after they were read, and opens on the first of them", () => {
    const seen = markRead(doc, null, "sketches");
    const later: ChatDoc = {
      ...doc,
      version: 7,
      tabs: [
        { key: "charter", title: "Charter", version: 1 },
        { key: "plan", title: "Plan", version: 7 },
        { key: "sketches", title: "Sketches", version: 6 },
      ],
    };
    expect([...unseenTabs(later, seen)]).toEqual(["plan", "sketches"]);
    expect(docChanged(later, seen)).toBe(true);
    expect(openingTab(later, seen)).toBe("plan");
    const read = markRead(later, markRead(later, seen, "plan"), "sketches");
    expect(docChanged(later, read)).toBe(false);
  });

  it("opens on the tab last read when nothing is new, else the first; Pages without tabs", () => {
    expect(openingTab(doc, null)).toBe("charter");
    expect(openingTab(doc, markRead(doc, null, "sketches"))).toBe("sketches");
    expect(openingTab({ ...doc, tabs: [] }, null)).toBe(PAGES_TAB);
  });

  it("is named for the charter whose doc it is, else for the doc", () => {
    const charter = { number: 226, page: "aaaaaaaaaaaa" } as CharterSet;
    expect(docButtonLabel(doc, [charter])).toBe("Charter #226");
    expect(docButtonLabel(doc, [{ ...charter, page: null }])).toBe("Dev platform charter");
  });

  it("reads what was stored, and nothing from a damaged entry", () => {
    const seen = markRead(doc, null, "plan");
    expect(parseDocSeen(JSON.stringify(seen))).toEqual(seen);
    expect(parseDocSeen("{not json")).toBeNull();
    expect(parseDocSeen(JSON.stringify({ tabs: {} }))).toBeNull();
  });

  it("reads the hub's doc beside the chat's pages, and none when it sends none", () => {
    const parsed = parseChatArtifacts({
      charters: [],
      artifacts: [],
      doc: { id: "aaaaaaaaaaaa", title: "Doc", version: 2, tabs: [{ key: "plan", version: 2 }] },
    });
    expect(parsed.doc).toEqual({
      id: "aaaaaaaaaaaa",
      title: "Doc",
      version: 2,
      tabs: [{ key: "plan", title: "plan", version: 2 }],
    });
    expect(parseChatArtifacts({ charters: [], artifacts: [] }).doc).toBeNull();
  });
});
