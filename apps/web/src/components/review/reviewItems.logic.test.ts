import { describe, expect, it } from "vite-plus/test";

import { collectReviewLinks, collectReviewPages, reviewAppTarget } from "./reviewItems.logic";

describe("collectReviewLinks", () => {
  it("lists each link once, newest message first, with markdown labels", () => {
    const links = collectReviewLinks([
      "Preview at http://box.tail1.ts.net:5173/preview.",
      "Done: [the dashboard](https://example.com/dash) and http://box.tail1.ts.net:5173/preview",
    ]);
    expect(links.map((link) => [link.url, link.label, link.embeddable])).toEqual([
      ["https://example.com/dash", "the dashboard", false],
      ["http://box.tail1.ts.net:5173/preview", "box.tail1.ts.net:5173/preview", true],
    ]);
  });

  it("hides the retired hub Board address", () => {
    expect(
      collectReviewLinks([
        "https://t3-hub.tail1.ts.net/board and https://t3-hub.tail1.ts.net/a/abc",
      ]).map((link) => link.url),
    ).toEqual(["https://t3-hub.tail1.ts.net/a/abc"]);
  });

  it("keeps localhost addresses: the side browser runs on the chat's machine and opens them", () => {
    const links = collectReviewLinks(["Try http://localhost:2000 and http://127.0.0.1:3000/x."]);
    expect(links.map((link) => [link.url, link.local, link.embeddable])).toEqual([
      ["http://localhost:2000", true, true],
      ["http://127.0.0.1:3000/x", true, true],
    ]);
  });

  it("trims trailing punctuation and unopened brackets", () => {
    const links = collectReviewLinks(["(see http://10.0.0.5:3000/a/b), then https://x.dev/c?d=1."]);
    expect(links.map((link) => link.url)).toEqual([
      "http://10.0.0.5:3000/a/b",
      "https://x.dev/c?d=1",
    ]);
    expect(links[0]?.embeddable).toBe(true);
  });

  it("skips excluded links such as pull requests", () => {
    const pr = "https://github.com/o/r/pull/12";
    expect(collectReviewLinks([`Opened ${pr}`], new Set([pr]))).toEqual([]);
  });

  it("treats Tailscale and private ranges as embeddable, public hosts as not", () => {
    const links = collectReviewLinks([
      "http://box.tail1234.ts.net:8080 http://192.168.1.9 http://172.40.0.1 https://github.com",
    ]);
    expect(links.map((link) => link.embeddable)).toEqual([true, true, false, false]);
  });

  it("names the repository for GitHub links written as bare numbers", () => {
    const links = collectReviewLinks([
      "[#2](https://github.com/o/hp-envy-ops/issues/2) and [the fix](https://github.com/o/r/pull/9) https://github.com/o/r/issues/4",
    ]);
    expect(links.map((link) => link.label)).toEqual(["hp-envy-ops#2", "the fix", "r#4"]);
  });

  it("picks the newest Tailscale link as the app to review", () => {
    const links = collectReviewLinks([
      "Old build at http://box.tail1.ts.net:5173",
      "New build at http://box.tail1.ts.net:5174/app and docs at https://example.com",
    ]);
    expect(reviewAppTarget(links)?.url).toBe("http://box.tail1.ts.net:5174/app");
  });

  it("prefers the newest localhost page over a Tailscale address", () => {
    const links = collectReviewLinks([
      "Old at http://localhost:5173",
      "Built: http://localhost:5174/bids, also http://box.tail1.ts.net:8447",
    ]);
    expect(reviewAppTarget(links)?.url).toBe("http://localhost:5174/bids");
  });

  it("never takes the hub or its artifacts for the app", () => {
    const links = collectReviewLinks([
      "App: http://box.tail1.ts.net:5173/ Sheet: https://t3-hub.tail1.ts.net/a/abc",
    ]);
    expect(reviewAppTarget(links)?.url).toBe("http://box.tail1.ts.net:5173/");
    expect(reviewAppTarget(links, "box.tail1.ts.net:5173")).toBeNull();
  });
});

describe("collectReviewPages", () => {
  const message = (position: number, text: string) =>
    ({ position, item: { type: "assistant_message", streaming: false, text } }) as never;

  it("skips the retired Board page but keeps other hub pages", () => {
    const pages = collectReviewPages([
      message(1, "[BizDev Leads · board](https://t3-hub.tail1.ts.net/a/dc25e6910b21)"),
      message(2, "[Sprint sheet](https://t3-hub.tail1.ts.net/a/0123456789ab)"),
    ]);
    expect(pages.map((page) => page.title)).toEqual(["Sprint sheet"]);
  });
});
