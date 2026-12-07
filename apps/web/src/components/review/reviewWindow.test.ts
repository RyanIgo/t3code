import { describe, expect, it } from "vite-plus/test";

import { initialReviewView } from "./reviewWindow";

describe("initialReviewView", () => {
  it("opens on the Work Items by default", () => {
    expect(initialReviewView(null, null)).toBe("items");
  });

  it("keeps the chat alone when that was picked last", () => {
    expect(initialReviewView("chat", null)).toBe("chat");
  });

  it("opens the Items for a link to an item, even after picking the chat", () => {
    expect(initialReviewView("chat", 3)).toBe("items");
  });

  it("sends the retired Page and side views to the Items", () => {
    expect(initialReviewView("page", null)).toBe("items");
    expect(initialReviewView("side", null)).toBe("items");
  });
});
