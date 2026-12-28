import { describe, expect, it } from "vite-plus/test";

import { docPage } from "./docPage.mjs";
import {
  cleanTabs,
  editTab,
  restoredTabs,
  versionRecord,
  versionSummary,
  wordDiff,
} from "./livingDocs.mjs";

const doc = (tabs, version = 3) => ({ id: "abcdefabcdef", title: "Charter #226", version, tabs });

describe("cleanTabs", () => {
  it("starts a doc with the four charter tabs when none are given", () => {
    const { tabs } = cleanTabs(undefined, 1);
    expect(tabs.map((tab) => tab.title)).toEqual(["Charter", "Plan", "Sketches", "Notes"]);
    expect(tabs.every((tab) => tab.html === "" && tab.version === 1)).toBe(true);
  });
  it("refuses duplicate or odd tab keys", () => {
    expect(cleanTabs([{ key: "plan" }, { key: "Plan" }], 1).error).toMatch(/twice/);
    expect(cleanTabs([{ key: "../x" }], 1).error).toMatch(/lowercase/);
    expect(cleanTabs([], 1).error).toMatch(/needs tabs/);
  });
});

describe("editTab", () => {
  const current = doc([
    { key: "charter", title: "Charter", html: "<p>a</p>", version: 1 },
    { key: "plan", title: "Plan", html: "<p>b</p>", version: 3 },
  ]);
  it("replaces one tab and stamps it with the new version, leaving the others", () => {
    const { tabs } = editTab(current, { key: "plan", html: "<p>c</p>" }, 4);
    expect(tabs[1]).toEqual({ key: "plan", title: "Plan", html: "<p>c</p>", version: 4 });
    expect(tabs[0]).toBe(current.tabs[0]);
  });
  it("refuses an edit made on top of a version older than the tab's last change", () => {
    const refused = editTab(current, { key: "plan", html: "<p>c</p>", baseVersion: 2 }, 4);
    expect(refused.status).toBe(409);
    expect(refused.error).toMatch(/Plan tab changed in version 3/);
  });
  it("lets an edit through when only another tab changed since the version read", () => {
    expect(editTab(current, { key: "charter", html: "x", baseVersion: 2 }, 4).tabs).toBeTruthy();
  });
  it("adds a new tab at the end", () => {
    const { tabs } = editTab(current, { key: "notes", html: "n" }, 4);
    expect(tabs.at(-1)).toMatchObject({ key: "notes", title: "Notes", version: 4 });
  });
});

describe("restoredTabs and version records", () => {
  it("keeps the version of tabs the restore doesn't change", () => {
    const now = doc([
      { key: "charter", title: "Charter", html: "same", version: 1 },
      { key: "plan", title: "Plan", html: "new", version: 3 },
    ]);
    const tabs = restoredTabs(
      now,
      {
        tabs: [
          { key: "charter", title: "Charter", html: "same" },
          { key: "plan", title: "Plan", html: "old" },
        ],
      },
      4,
    );
    expect(tabs.map((tab) => tab.version)).toEqual([1, 4]);
    expect(tabs[1].html).toBe("old");
  });
  it("keeps each version whole and keyed, so it imports on its own", () => {
    const record = versionRecord(doc([{ key: "plan", title: "Plan", html: "x", version: 3 }]), {
      change: "tab",
      tab: "plan",
      by: "zbook",
      author: "M8 helper",
      at: "2026-12-28T15:00:00.000Z",
    });
    expect(record).toEqual({
      doc: "abcdefabcdef",
      version: 3,
      title: "Charter #226",
      change: "tab",
      tab: "plan",
      by: "zbook",
      author: "M8 helper",
      at: "2026-12-28T15:00:00.000Z",
      tabs: [{ key: "plan", title: "Plan", html: "x" }],
    });
    expect(versionSummary(record)).not.toHaveProperty("tabs");
  });
});

describe("wordDiff", () => {
  it("marks words taken out and put in", () => {
    expect(wordDiff("Out: comments, rest", "Out: tracked suggestions, rest")).toEqual([
      { op: "same", text: "Out: " },
      { op: "del", text: "comments," },
      { op: "ins", text: "tracked suggestions, " },
      { op: "same", text: "rest" },
    ]);
  });
});

describe("docPage", () => {
  it("never lets tab content close the boot script", () => {
    const html = docPage(
      doc([{ key: "plan", title: "Plan", html: "</script><script>alert(1)</script>", version: 1 }]),
    );
    expect(html.match(/<\/script>/g)).toHaveLength(2);
  });
});
