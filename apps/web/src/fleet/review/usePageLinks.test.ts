import { describe, expect, it, vi } from "vite-plus/test";

import { cardScreenFrom, cardTabMemory, createCardTab, pageLinkFrom } from "./usePageLinks";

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
  const storage = () => {
    const kept = new Map<string, string>();
    return {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    };
  };
  const chat = (name = "a", session = storage()) => {
    const tabs = new Map<string, string>([["own", "https://example.com/"]]);
    let opened = 0;
    /** A window's follower; a new one is what a reload leaves: only the session's storage. */
    const follower = () =>
      createCardTab({
        open: async (url) => {
          const id = `tab${(opened += 1)}`;
          tabs.set(id, url);
          return id;
        },
        close: async (id) => void tabs.delete(id),
        has: (id) => tabs.has(id),
        memory: cardTabMemory(name, session),
        tabsBackMs: 400,
      });
    const urls = () => [...tabs].filter(([id]) => id !== "own").map(([, url]) => url);
    return { tabs, follower, follow: follower(), urls };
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

  it("still follows after a reload, also when the tab comes back later", async () => {
    const { follow, follower, urls, tabs } = chat();
    await follow(card("one", true));
    await follower()(card("two"));
    expect(urls()).toEqual(["https://app/two"]);
    tabs.delete("tab2");
    setTimeout(() => tabs.set("tab2", "https://app/two"), 150);
    await follower()(card("three"));
    expect(urls()).toEqual(["https://app/three"]);
  });

  it("closes the old tab that comes back after he opened the next card's", async () => {
    const { follow, follower, urls, tabs } = chat();
    await follow(card("one", true));
    tabs.delete("tab1");
    await follower()(card("two", true));
    tabs.set("tab1", "https://app/one");
    await vi.waitFor(() => expect(urls()).toEqual(["https://app/two"]));
  });

  it("keeps each chat's own tab", async () => {
    const session = storage();
    const [a, b] = [chat("a", session), chat("b", session)];
    await a.follow(card("one", true));
    await b.follow(card("other", true));
    await a.follower()(card("two"));
    expect(a.urls()).toEqual(["https://app/two"]);
    expect(b.urls()).toEqual(["https://app/other"]);
    await b.follower()({ card: null, url: null, open: false });
    expect(b.urls()).toEqual([]);
    expect(a.urls()).toEqual(["https://app/two"]);
  });

  it("reads only Work Items' messages, with web links", () => {
    const said = { chat: "t", card: "a", url: "https://app/a", open: true };
    const message = { type: "t3-fleet:card-screen", ...said };
    expect(cardScreenFrom(message)).toEqual(said);
    expect(cardScreenFrom({ ...message, url: "javascript:alert(1)" })?.url).toBeNull();
    expect(cardScreenFrom({ type: "t3-fleet:open-link", url: "https://app/a" })).toBeNull();
  });
});
