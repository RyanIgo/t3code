import { describe, expect, it } from "vite-plus/test";

import { applyPinChange } from "./pinnedChats";

const a = { environmentId: "e1", threadId: "a" };
const b = { environmentId: "e1", threadId: "b" };
const c = { environmentId: "e2", threadId: "c" };
const ids = (pins: readonly { threadId: string }[]) => pins.map((pin) => pin.threadId);

describe("applyPinChange (matches the hub's fleet/hub/pins.mjs)", () => {
  it("pins once, at the end, and unpins", () => {
    expect(ids(applyPinChange([a], { action: "pin", ref: b }))).toEqual(["a", "b"]);
    expect(ids(applyPinChange([a, b], { action: "pin", ref: a }))).toEqual(["a", "b"]);
    expect(ids(applyPinChange([a, b], { action: "unpin", ref: a }))).toEqual(["b"]);
  });

  it("reorders by the refs named and keeps the rest after them", () => {
    expect(ids(applyPinChange([a, b, c], { action: "reorder", order: [c, a, c] }))).toEqual([
      "c",
      "a",
      "b",
    ]);
  });
});
