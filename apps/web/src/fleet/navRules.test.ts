import { describe, expect, it } from "vite-plus/test";

import flagsFile from "../../../../release-flags.json";
import {
  backTarget,
  columnSearch,
  historyFor,
  NAV_RULES_FLAG,
  phoneHidesSidebarButton,
} from "./navRules";
import { parseFlags } from "./releaseFlags";

describe("#102 flag", () => {
  it("is in release-flags.json for its Work Item, at dev or later", () => {
    const flag = parseFlags(flagsFile).get(NAV_RULES_FLAG);
    expect(flag?.item).toContain("#102");
  });
});

describe("phone ☰ per route (R5)", () => {
  const routes = [
    "/hub/overview",
    "/hub/items",
    "/hub/answer",
    "/repos/cfe-drawings",
    "/repos/cfe-drawings/tickets/k1",
    "/env-1/thread-1",
    "/a/0123abcd",
    "/settings/general",
  ];
  it("shows on every page with the rules on", () => {
    for (const route of routes) expect(phoneHidesSidebarButton(route, true)).toBe(false);
  });
  it("flag off: Work Items and the repo pages hide it, as before", () => {
    expect(phoneHidesSidebarButton("/hub/items", false)).toBe(true);
    expect(phoneHidesSidebarButton("/hub/repos", false)).toBe(true);
    expect(phoneHidesSidebarButton("/repos/cfe-drawings", false)).toBe(true);
    expect(phoneHidesSidebarButton("/hub/overview", false)).toBe(false);
    expect(phoneHidesSidebarButton("/env-1/thread-1", false)).toBe(false);
  });
});

describe("Close and dismiss (R6)", () => {
  it("replace the address with the rules on, so Back never reopens", () => {
    expect(historyFor("close", true)).toBe("replace");
    expect(historyFor("open", true)).toBe("push");
  });
  it("flag off: push, as before", () => {
    expect(historyFor("close", false)).toBe("push");
    expect(historyFor("open", false)).toBe("push");
  });
});

describe("Work Items ‹ on the phone (R6)", () => {
  it("goes to the chat when the app has nothing behind it", () => {
    expect(backTarget(false, true)).toBe("parent");
    expect(backTarget(true, true)).toBe("history");
  });
  it("flag off: always browser Back", () => {
    expect(backTarget(false, false)).toBe("history");
    expect(backTarget(true, false)).toBe("history");
  });
});

describe("the computer's column marks what is open", () => {
  const items: { readonly open?: string; thread: string; item: number } = { thread: "t1", item: 3 };
  it("marks a chat's Work Items on /hub/items with the rules on", () => {
    expect(columnSearch("/hub/items", items, true)).toEqual({ ...items, open: "items" });
    expect(columnSearch("/hub/overview", { open: "steer" }, true)).toEqual({ open: "steer" });
  });
  it("flag off: only the home's own address", () => {
    expect(columnSearch("/hub/items", items, false)).toEqual({});
    expect(columnSearch("/hub/overview", { open: "steer" }, false)).toEqual({ open: "steer" });
    expect(columnSearch("/repos/x", { open: "steer" }, false)).toEqual({});
  });
});
