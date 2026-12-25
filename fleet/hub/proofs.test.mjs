// agents record what they proved on an item (code tests, an end-to-end run with pictures,
// a live check), shown on its Testing section; only with the testing flag on.
import { describe, expect, it } from "vite-plus/test";

import { changeItems, emptyItems } from "./workItems.mjs";

let n = 0;
const ctx = (extra = {}) => ({
  at: `2026-12-25T10:00:${String(n).padStart(2, "0")}Z`,
  by: "agent",
  id: `p${++n}`,
  hubFlags: { testing: true },
  ...extra,
});
const item = () => changeItems(emptyItems(), { op: "create", title: "Header" }, ctx()).state;
const proof = (extra) => ({
  op: "comment",
  item: 1,
  kind: "proof",
  level: "code",
  text: "Header layout tests",
  ...extra,
});
const SHOT = "0123456789abcdef01234567.png";

describe("agent proofs (#214)", () => {
  it("records a code proof with its result and build", () => {
    const { comment, error } = changeItems(
      item(),
      proof({ result: "vp test run header: 4 passed", build: "a1b2c3d" }),
      ctx(),
    );
    expect(error).toBeUndefined();
    expect(comment).toMatchObject({
      kind: "proof",
      level: "code",
      by: "agent",
      text: "Header layout tests",
      result: "vp test run header: 4 passed",
      build: "a1b2c3d",
    });
  });

  it("an end-to-end proof needs a screenshot", () => {
    expect(changeItems(item(), proof({ level: "e2e" }), ctx()).error).toMatch(
      /needs at least one screenshot/,
    );
    const { comment } = changeItems(item(), proof({ level: "e2e", images: [SHOT] }), ctx());
    expect(comment.images).toEqual([SHOT]);
  });

  it("refuses an unknown level, an empty proof, and a proof from Rigo", () => {
    expect(changeItems(item(), proof({ level: "vibes" }), ctx()).error).toBe(
      "A proof is one of: code, e2e, live.",
    );
    expect(changeItems(item(), proof({ text: "", images: [SHOT] }), ctx()).error).toBe(
      "A proof needs what was proved.",
    );
    expect(changeItems(item(), proof({ text: "" }), ctx()).error).toBe(
      "A comment needs text or a picture.",
    );
    expect(changeItems(item(), proof(), ctx({ by: "Rigo" })).error).toMatch(/^You can post/);
  });

  it("is refused while the testing flag is off", () => {
    expect(changeItems(item(), proof(), ctx({ hubFlags: {} })).error).toMatch(/^Agents can post/);
  });
});
