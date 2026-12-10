import { describe, expect, it } from "vite-plus/test";

import { createMemoryHistory } from "@tanstack/react-router";

import { hasReviewParam } from "../../fleet/fleetLinks";
import {
  reviewUrl,
  initialReviewView,
  linkedPanelFrom,
  linkedSurfaceFrom,
  reviewLeaveAddress,
  reviewOpenAddress,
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

describe("reviewUrl", () => {
  it("keeps the page and adds review, so the same tab switches mode", () => {
    expect(reviewUrl("/env/thread#x", "https://hub.example/home")).toBe(
      "https://hub.example/env/thread?review=#x",
    );
  });
});

describe("#101 Review by address", () => {
  it("is on only while the address has ?review", () => {
    expect(hasReviewParam("?review")).toBe(true);
    expect(hasReviewParam("?item=3&review=")).toBe(true);
    expect(hasReviewParam("?item=3")).toBe(false);
    expect(hasReviewParam("")).toBe(false);
  });

  it("opens a chat's Review at its own address and leaves it for the plain chat", () => {
    expect(reviewOpenAddress("/env/t1")).toBe("/env/t1?review");
    expect(reviewLeaveAddress({ pathname: "/env/t1", searchStr: "?review&item=3", hash: "" })).toBe(
      "/env/t1?item=3",
    );
    expect(reviewLeaveAddress({ pathname: "/env/t1", searchStr: "?review", hash: "x" })).toBe(
      "/env/t1#x",
    );
  });

  it("Back after Review returns to the page it was opened from, out of Review", () => {
    const history = createMemoryHistory({ initialEntries: ["/repos/precon"] });
    history.push(reviewOpenAddress("/env/t1"));
    expect(history.location.pathname).toBe("/env/t1");
    expect(hasReviewParam(history.location.search)).toBe(true);
    history.back();
    expect(history.location.pathname).toBe("/repos/precon");
    expect(hasReviewParam(history.location.search)).toBe(false);
  });

  it("leaving the chat for another page leaves Review", () => {
    const history = createMemoryHistory({ initialEntries: ["/env/t1?review&item=2"] });
    expect(hasReviewParam(history.location.search)).toBe(true);
    history.push("/repos/precon");
    expect(hasReviewParam(history.location.search)).toBe(false);
  });

  it("Leave Review replaces the entry, so Back doesn't reopen it", () => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview"] });
    history.push(reviewOpenAddress("/env/t1"));
    history.replace(
      reviewLeaveAddress({ pathname: "/env/t1", searchStr: history.location.search, hash: "" }),
    );
    expect(history.location.pathname).toBe("/env/t1");
    expect(hasReviewParam(history.location.search)).toBe(false);
    history.back();
    expect(history.location.pathname).toBe("/hub/overview");
  });
});
