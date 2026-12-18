import { describe, expect, it } from "vite-plus/test";

import {
  cardNextLines,
  cleanNextLine,
  NEXT_LINE_SHOWN_MS,
  NEXT_LINES_KEEP,
  nextBacked,
  storeNextLine,
} from "./nextLines.mjs";

describe("chat Next lines on the hub (#200)", () => {
  it("counts a running helper or the chat's own open release as backing", () => {
    expect(nextBacked({ helpers: [{ run: { state: "running" } }] })).toBe(true);
    expect(nextBacked({ deploys: [{ status: "requested" }] })).toBe(true);
    expect(
      nextBacked({ helpers: [{ run: { state: "idle" } }], deploys: [{ status: "done" }] }),
    ).toBe(false);
  });

  it("takes only a known kind with text", () => {
    expect(cleanNextLine({ kind: "you", text: "  1. Test #12 " })).toEqual({
      kind: "you",
      text: "1. Test #12",
    });
    expect(cleanNextLine({ kind: "later", text: "x" })).toBeNull();
    expect(cleanNextLine({ kind: "me", text: " " })).toBeNull();
  });

  it("keeps the newest lines past the cap", () => {
    const doc = {};
    for (let n = 0; n <= NEXT_LINES_KEEP; n++)
      storeNextLine(doc, `t${n}`, { kind: "idle", text: "x" }, new Date(n * 1000).toISOString());
    expect(Object.keys(doc.nextLines)).toHaveLength(NEXT_LINES_KEEP);
    expect(doc.nextLines.t0).toBeUndefined();
    expect(doc.nextLines[`t${NEXT_LINES_KEEP}`].kind).toBe("idle");
  });

  it("sends the cards only recent lines", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");
    const shown = cardNextLines(
      {
        fresh: { kind: "you", text: "1. Test #12", at: "2026-12-18T11:00:00Z" },
        old: { kind: "me", text: "x", at: new Date(now - NEXT_LINE_SHOWN_MS - 1).toISOString() },
      },
      now,
    );
    expect(Object.keys(shown)).toEqual(["fresh"]);
  });
});
