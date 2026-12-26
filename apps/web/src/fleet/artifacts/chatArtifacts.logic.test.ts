import { describe, expect, it } from "vite-plus/test";

import {
  activeCount,
  artifactSections,
  isActive,
  noteName,
  parseChatArtifacts,
  parseMyNotes,
  picturesOf,
} from "./chatArtifacts.logic";
import { linkMenuFrom } from "./linkMenuMessage";

const HUB_ANSWER = {
  charters: [
    {
      number: 8,
      title: "Precon split to production",
      status: "in-progress",
      page: "61a2b5341a70",
      outcome: "Estimators use the new Precon.",
      inScope: ["a reader"],
      outOfScope: [],
      risks: [],
      definitions: [{ term: "Cutover", meaning: "the moment" }],
      milestones: [
        { label: "M1", title: "Where it stands", estimate: "~2h", number: 9, state: "done" },
      ],
    },
    { number: 3, title: "Split plan v1", status: "replaced", milestones: [] },
    { number: "x", title: "bad", status: "draft" },
  ],
  artifacts: [
    {
      id: "aaaaaaaaaaaa",
      title: "The new Precon reads its own bids",
      group: "short",
      status: "for-review",
      items: [10],
    },
    {
      id: "bbbbbbbbbbbb",
      title: "Where the split stands (M1)",
      group: "short",
      status: "reviewed",
      items: [9],
    },
    { id: "cccccccccccc", title: "Old mockup", group: "short", status: null, items: [] },
    {
      id: "dddddddddddd",
      title: "Charter: an older plan",
      group: "long",
      status: "in-progress",
      items: [],
    },
    { id: "not-an-id", title: "bad", group: "short", status: "draft" },
  ],
};

const note = (id: string, status: "active" | "archived", extra = {}) => ({
  id,
  thread: "t1",
  title: "",
  text: "First line\nsecond",
  images: [],
  status,
  updatedAt: "2026-12-26T00:00:00Z",
  ...extra,
});

describe("Artifacts pop-up (#216)", () => {
  it("reads the hub's list and drops what it can't place", () => {
    const parsed = parseChatArtifacts(HUB_ANSWER);
    expect(parsed.charters.map((c) => c.number)).toEqual([8, 3]);
    expect(parsed.artifacts.map((a) => a.id)).toEqual([
      "aaaaaaaaaaaa",
      "bbbbbbbbbbbb",
      "cccccccccccc",
      "dddddddddddd",
    ]);
    expect(parsed.artifacts[2]?.status).toBeNull();
    expect(parseChatArtifacts(null)).toEqual({ charters: [], artifacts: [] });
  });

  it("splits Active and Inactive, grouped Long term, Short term, My notes", () => {
    const artifacts = parseChatArtifacts(HUB_ANSWER);
    const notes = parseMyNotes({ notes: [note("n1", "active"), note("n2", "archived")] });
    const active = artifactSections(artifacts, notes, true);
    expect(active.map((s) => [s.title, s.rows.map((r) => r.key)])).toEqual([
      ["Long term", ["c8", "dddddddddddd"]],
      ["Short term", ["aaaaaaaaaaaa"]],
      ["My notes", ["n1"]],
    ]);
    const inactive = artifactSections(artifacts, notes, false);
    expect(inactive.map((s) => [s.title, s.rows.map((r) => r.key)])).toEqual([
      ["Long term", ["c3"]],
      ["Short term", ["bbbbbbbbbbbb", "cccccccccccc"]],
      ["My notes", ["n2"]],
    ]);
    expect(activeCount(artifacts, notes)).toBe(4);
  });

  it("keeps each kind's ladder: a reviewed write-up is the record, a reviewed charter carries on", () => {
    expect(isActive("short", "reviewed")).toBe(false);
    expect(isActive("short", "draft")).toBe(true);
    expect(isActive("long", "reviewed")).toBe(true);
    expect(isActive("long", "done")).toBe(false);
    expect(isActive("note", "archived")).toBe(false);
    expect(isActive("short", null)).toBe(false);
  });

  it("names a note by its title, else its first line", () => {
    expect(noteName({ title: "", text: "\n  Bid board ideas \nmore" })).toBe("Bid board ideas");
    expect(noteName({ title: "Mine", text: "x" })).toBe("Mine");
    expect(noteName({ title: " ", text: "" })).toBe("Untitled note");
  });

  it("takes only pictures, up to the room left", () => {
    const files = [
      new File(["a"], "a.png", { type: "image/png" }),
      new File(["b"], "b.txt", { type: "text/plain" }),
      new File(["c"], "c.jpg", { type: "image/jpeg" }),
    ];
    expect(picturesOf(files, 5).map((f) => f.name)).toEqual(["a.png", "c.jpg"]);
    expect(picturesOf(files, 1).map((f) => f.name)).toEqual(["a.png"]);
    expect(picturesOf(files, 0)).toEqual([]);
  });

  it("answers a page's link-menu ask only for web links with a place", () => {
    expect(
      linkMenuFrom({ type: "t3-page:link-menu", url: "https://x.test/a", x: 4, y: 9 }),
    ).toEqual({
      url: "https://x.test/a",
      x: 4,
      y: 9,
    });
    expect(
      linkMenuFrom({ type: "t3-page:link-menu", url: "javascript:alert(1)", x: 1, y: 1 }),
    ).toBeNull();
    expect(
      linkMenuFrom({ type: "t3-page:link-menu", url: "https://x.test", x: "1", y: 1 }),
    ).toBeNull();
    expect(linkMenuFrom({ type: "other", url: "https://x.test", x: 1, y: 1 })).toBeNull();
  });
});
