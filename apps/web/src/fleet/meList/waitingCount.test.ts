import { describe, expect, it } from "vite-plus/test";

import { sketchCount, waitingTotal } from "./waitingCount";

describe("the one waiting number", () => {
  const review = [{ kind: "test" }, { kind: "mockup" }, { kind: "sheet" }];

  it("counts sketches and sheets to mark, not review cards", () => {
    expect(sketchCount(review)).toBe(2);
    expect(sketchCount(undefined)).toBe(0);
  });

  it("adds the sketches Your turn shows to the cards' own counts", () => {
    const cards = [{ count: 1 }, { count: 3 }];
    expect(waitingTotal(cards, sketchCount(review), true)).toBe(6);
    expect(waitingTotal(cards, sketchCount(review), false)).toBe(4);
  });
});
