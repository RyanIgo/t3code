import { describe, expect, it } from "vite-plus/test";

import {
  initialReviewView,
  linkedPanelFrom,
  linkedSurfaceFrom,
  reviewRecoveryShown,
  unavailableChatItemsHref,
} from "./reviewWindow";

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

describe("one address: a chat whose machine isn't connected", () => {
  it("offers the item on the hub's Work Items page, which still has it", () => {
    expect(unavailableChatItemsHref("t:1", "?review&item=4")).toBe(
      "/hub/items?thread=t%3A1&item=4",
    );
    expect(unavailableChatItemsHref("t1", "?review&item=0")).toBe("/hub/items?thread=t1&item=0");
    expect(unavailableChatItemsHref("t1", "?review&items")).toBe("/hub/items?thread=t1");
    expect(unavailableChatItemsHref("t1", "?review&item=x")).toBe("/hub/items?thread=t1");
  });
});

describe("one address: Review on a chat that can't show on a connected machine", () => {
  const base = {
    review: true,
    background: false,
    hasView: false,
    hasRedirect: false,
    renderState: "missing" as const,
  };

  it("shows the way out for a deleted or missing chat with nothing else on screen", () => {
    expect(reviewRecoveryShown(base)).toBe(true);
  });

  it("stays out of the way when not in Review, in the background, or when something else shows", () => {
    expect(reviewRecoveryShown({ ...base, review: false })).toBe(false);
    expect(reviewRecoveryShown({ ...base, background: true })).toBe(false);
    expect(reviewRecoveryShown({ ...base, hasView: true })).toBe(false);
    expect(reviewRecoveryShown({ ...base, hasRedirect: true })).toBe(false);
    expect(reviewRecoveryShown({ ...base, renderState: "loading" })).toBe(false);
    expect(reviewRecoveryShown({ ...base, renderState: "ready" })).toBe(false);
  });
});
