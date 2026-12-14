import { describe, expect, it } from "vite-plus/test";

import { onePageListShown, onePageView } from "./onePage";

describe("onePageView", () => {
  it("opens a chat with no Work Items as just the chat", () => {
    expect(onePageView({ stored: "items", loaded: true, empty: true, asked: false })).toBe("chat");
  });

  it("shows an empty chat's items once they were asked for", () => {
    expect(onePageView({ stored: "items", loaded: true, empty: true, asked: true })).toBe("items");
  });

  it("keeps the last pick for a chat with items, and while they load", () => {
    expect(onePageView({ stored: "items", loaded: true, empty: false, asked: false })).toBe(
      "items",
    );
    expect(onePageView({ stored: "chat", loaded: true, empty: false, asked: true })).toBe("chat");
    expect(onePageView({ stored: "items", loaded: false, empty: true, asked: false })).toBe(
      "items",
    );
  });
});

describe("onePageListShown", () => {
  it("keeps the list beside the chat when the chat has items", () => {
    expect(onePageListShown({ view: "chat", loaded: true, empty: false })).toBe(true);
  });

  it("drops the list for a chat with no items", () => {
    expect(onePageListShown({ view: "chat", loaded: true, empty: true })).toBe(false);
  });

  it("always shows it with the Work Items open", () => {
    expect(onePageListShown({ view: "items", loaded: true, empty: true })).toBe(true);
  });
});
