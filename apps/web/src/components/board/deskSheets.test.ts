import { describe, expect, it } from "vite-plus/test";

import {
  type SheetSummary,
  sheetFinished,
  sheetIsIncomplete,
  sheetsForItem,
  sheetsTestingPr,
  sheetTurn,
  uncheckedRows,
} from "./deskSheets";
import type { DeskItem } from "./desk.logic";
import { EMPTY_DESK_NOTES } from "./deskNotes.logic";

const sheet = (
  title: string,
  counts: Partial<SheetSummary["counts"]>,
  extra: Partial<SheetSummary> = {},
): SheetSummary => ({
  id: title,
  title,
  updatedAt: "2026-11-24T03:00:00.000Z",
  thread: null,
  counts: { total: 4, pass: 0, fail: 0, skip: 0, blocked: 0, ...counts },
  ...extra,
});

describe("sheetTurn", () => {
  it("counts a note without pass or fail as answered", () => {
    expect(uncheckedRows(sheet("a", { pass: 3, noted: 1 }).counts)).toBe(0);
  });
  it("is the chat's turn once submitted with notes, until it republishes", () => {
    const sent = sheet("a", { pass: 3, noted: 1 }, { submittedAt: "2026-11-24T11:00:00.000Z" });
    expect(sheetTurn(sent)).toBe("agent");
    expect(sheetTurn({ ...sent, updatedAt: "2026-11-24T12:00:00.000Z" })).toBe("issues");
    // Every check answered and sent: a to-do pointing at it is pointing at an earlier pass.
    expect(sheetFinished(sent)).toBe(true);
    expect(sheetFinished(sheet("a", { pass: 4 }))).toBe(false);
  });
  it("is the chat's turn after a submit even with checks left", () => {
    expect(sheetTurn(sheet("a", { pass: 1 }, { submittedAt: "2026-11-24T11:00:00.000Z" }))).toBe(
      "agent",
    );
  });
  it("asks for Submit when every check is answered with notes", () => {
    expect(sheetTurn(sheet("a", { pass: 2, fail: 1, noted: 1 }))).toBe("issues");
  });
  it("is clean when all passed or skipped, and Rigo's with re-tests", () => {
    expect(sheetTurn(sheet("a", { pass: 3, skip: 1 }))).toBe("clean");
    expect(sheetTurn(sheet("a", { pass: 3, retest: 1 }))).toBe("rigo");
  });
});

describe("sheetsTestingPr", () => {
  const sheets = [
    sheet("Test sheet — PR cfe-bizdev #151 Step 3", {}),
    sheet("Review — PR cfe-drawings #151 Other repo", {}),
    sheet("#151 no repo named", {}),
  ];
  const pr = { repo: "cfevans/cfe-bizdev", number: 151, app: "BizDev Leads" };
  it("matches the repo and number, or the number alone within the app", () => {
    const titles = sheetsTestingPr(sheets, pr, () => "BizDev Leads").map((entry) => entry.title);
    expect(titles).toEqual(["Test sheet — PR cfe-bizdev #151 Step 3", "#151 no repo named"]);
  });
  it("ignores a bare number from another app", () => {
    expect(sheetsTestingPr(sheets, pr, () => "Precon")).toHaveLength(1);
  });
  it("counts a sheet named for the item the PR closes", () => {
    const fix = { repo: "cfevans/foundation", number: 104, app: "Materials" };
    const item = { repo: "cfevans/foundation", number: 103 };
    const named = [sheet("foundation#103 Weekly open PO report lists two POs", {})];
    expect(sheetsTestingPr(named, { ...fix, item }, () => "Materials")).toHaveLength(1);
    expect(sheetsTestingPr(named, fix, () => "Materials")).toHaveLength(0);
  });
});

describe("sheetsForItem", () => {
  it("skips a sheet that names the same number in another repo", () => {
    const item = {
      repo: "cfevans/cfe-drawings",
      number: 156,
      url: "https://github.com/cfevans/cfe-drawings/issues/156",
      pullRequests: [{ number: 352, url: "https://github.com/cfevans/cfe-drawings/pull/352" }],
    } as unknown as DeskItem;
    const titles = sheetsForItem(
      [
        sheet("Test sheet — PR cfe-bizdev #156 Step 4", {}),
        sheet("Review — PR cfe-drawings #352 Leveling", {}),
        sheet("cfe-drawings#156 Export watermark", {}),
        sheet("#156 no repo named", {}),
      ],
      item,
      EMPTY_DESK_NOTES,
    ).map((entry) => entry.title);
    expect(titles).toEqual([
      "Review — PR cfe-drawings #352 Leveling",
      "cfe-drawings#156 Export watermark",
      "#156 no repo named",
    ]);
  });
});

describe("sheetIsIncomplete", () => {
  it("needs the app's address, its start command and a link on a check, unless it's a checklist", () => {
    const rows = [{ title: "Opens", goTo: "https://app.ts.net/x" }];
    const where = null;
    const results = {};
    const app = { url: "https://app.ts.net", start: "pnpm dev", machine: "dell" };
    expect(sheetIsIncomplete({ id: "a", app, where, rows, results })).toBe(false);
    expect(sheetIsIncomplete({ id: "a", app: { url: app.url }, where, rows, results })).toBe(true);
    expect(sheetIsIncomplete({ id: "a", app: null, where, rows, results })).toBe(true);
    expect(sheetIsIncomplete({ id: "a", app: null, checklist: true, where, rows, results })).toBe(
      false,
    );
  });
});
