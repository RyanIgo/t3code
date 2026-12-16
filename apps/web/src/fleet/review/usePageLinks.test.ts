import { describe, expect, it } from "vite-plus/test";

import { cardScreenFrom, createCardTab, pageLinkFrom } from "./usePageLinks";

describe("pageLinkFrom", () => {
  it("takes web links from the Page frame", () => {
    expect(pageLinkFrom({ type: "t3-fleet:open-link", url: "https://example.com/a" })).toEqual({
      url: "https://example.com/a",
      split: false,
    });
    expect(
      pageLinkFrom({ type: "t3-fleet:open-link", url: "https://example.com/", split: true })?.split,
    ).toBe(true);
  });

  it("refuses other schemes, messages and junk", () => {
    expect(pageLinkFrom({ type: "t3-fleet:open-link", url: "javascript:alert(1)" })).toBeNull();
    expect(pageLinkFrom({ type: "t3-fleet:open-link", url: "not a url" })).toBeNull();
    expect(pageLinkFrom({ type: "t3-fleet:markup", url: "https://example.com" })).toBeNull();
    expect(pageLinkFrom(null)).toBeNull();
  });
});

describe("the tab with a test card's screen", () => {
  const chat = () => {
    const tabs = new Map<string, string>([["own", "https://example.com/"]]);
    let opened = 0;
    const follow = createCardTab({
      open: async (url) => {
        const id = `tab${(opened += 1)}`;
        tabs.set(id, url);
        return id;
      },
      close: async (id) => void tabs.delete(id),
      has: (id) => tabs.has(id),
    });
    return { tabs, follow, urls: () => [...tabs.values()].slice(1) };
  };
  const card = (id: string, open = false) => ({ card: id, url: `https://app/${id}`, open });

  it("moves to the next card's screen when the card changes", async () => {
    const { follow, urls, tabs } = chat();
    await follow(card("one", true));
    expect(urls()).toEqual(["https://app/one"]);
    await follow(card("two"));
    expect(urls()).toEqual(["https://app/two"]);
    expect(tabs.has("own")).toBe(true);
  });

  it("closes when the next card has no screen, or no card is left", async () => {
    const { follow, urls } = chat();
    await follow(card("one", true));
    await follow({ card: "question", url: null, open: false });
    expect(urls()).toEqual([]);
  });

  it("finds the tab of a card that changed while its screen was opening", async () => {
    const { follow, urls } = chat();
    await Promise.all([follow(card("one", true)), follow(card("two"))]);
    expect(urls()).toEqual(["https://app/two"]);
  });

  it("opens nothing by itself, stays for the same card, and forgets a tab he closed", async () => {
    const { follow, urls, tabs } = chat();
    await follow(card("one"));
    expect(urls()).toEqual([]);
    await follow(card("one", true));
    await follow(card("one"));
    expect([...tabs.keys()]).toEqual(["own", "tab1"]);
    tabs.delete("tab1");
    await follow(card("two"));
    expect(urls()).toEqual([]);
  });

  it("reads only Work Items' messages, with web links", () => {
    const message = { type: "t3-fleet:card-screen", card: "a", url: "https://app/a", open: true };
    expect(cardScreenFrom(message)).toEqual({ card: "a", url: "https://app/a", open: true });
    expect(cardScreenFrom({ ...message, url: "javascript:alert(1)" })?.url).toBeNull();
    expect(cardScreenFrom({ type: "t3-fleet:open-link", url: "https://app/a" })).toBeNull();
  });
});
