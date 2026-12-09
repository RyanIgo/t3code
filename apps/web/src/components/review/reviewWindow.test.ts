import { describe, expect, it } from "vite-plus/test";

import { reviewUrl, initialReviewView, linkedPanelFrom, linkedSurfaceFrom } from "./reviewWindow";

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

describe("review links", () => {
  const base = "https://hub.example/env/thread?review";

  it("opens Work Items on Deploys or Create, nothing else", () => {
    expect(linkedPanelFrom(`${base}&panel=deploys`)).toBe("deploys");
    expect(linkedPanelFrom(`${base}&panel=create`)).toBe("create");
    expect(linkedPanelFrom(`${base}&panel=other`)).toBeNull();
    expect(linkedPanelFrom(base)).toBeNull();
  });

  it("opens a web page in the browser and only this site's pictures in Mark up", () => {
    expect(
      linkedSurfaceFrom(`${base}&browse=${encodeURIComponent("https://hub.example/hub/repos")}`),
    ).toEqual({ browse: "https://hub.example/hub/repos", markup: null });
    expect(linkedSurfaceFrom(`${base}&markup=/fleet/workpages/images/abc`).markup).toBe(
      "https://hub.example/fleet/workpages/images/abc",
    );
    expect(linkedSurfaceFrom(`${base}&markup=https://other.example/x.png`).markup).toBeNull();
    expect(linkedSurfaceFrom(`${base}&browse=javascript:alert(1)`).browse).toBeNull();
  });
});

describe("reviewUrl", () => {
  it("keeps the page and adds review, so the same tab switches mode", () => {
    expect(reviewUrl("/env/thread#x", "https://hub.example/home")).toBe(
      "https://hub.example/env/thread?review=#x",
    );
  });
});
