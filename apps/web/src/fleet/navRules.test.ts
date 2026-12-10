import { describe, expect, it } from "vite-plus/test";

import flagsFile from "../../../../release-flags.json";
import { createMemoryHistory } from "@tanstack/react-router";

import {
  columnSearch,
  historyFor,
  moveTicket,
  NAV_RULES_FLAG,
  phoneHidesSidebarButton,
  upFromWorkItems,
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

describe("Close on Home (R6)", () => {
  it("replaces the address with the rules on, so Back never reopens", () => {
    expect(historyFor("close", true)).toBe("replace");
    expect(historyFor("open", true)).toBe("push");
  });
  it("flag off: push, as before", () => {
    expect(historyFor("close", false)).toBe("push");
    expect(historyFor("open", false)).toBe("push");
  });
});

describe("a repo page's ticket panel in history (R6)", () => {
  const repo = "/repos/cfe-drawings";
  const all = `${repo}/tickets/all`;
  const one = `${repo}/tickets/k1`;
  /** Repo → All tickets → a ticket → "All tickets" in it → dismiss, then Back. */
  const walk = (rules: boolean) => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview", repo] });
    moveTicket(history, all, null, "all", rules);
    moveTicket(history, one, "all", "k1", rules);
    moveTicket(history, all, "k1", "all", rules);
    moveTicket(history, repo, "all", null, rules);
    const afterDismiss = history.location.pathname;
    history.back();
    return { afterDismiss, afterBack: history.location.pathname };
  };
  it("dismiss lands on the repo and Back leaves it, never reopening a ticket", () => {
    expect(walk(true)).toEqual({ afterDismiss: repo, afterBack: "/hub/overview" });
  });
  it("a ticket's ‹ (dismiss) goes to the repo, not the list", () => {
    const history = createMemoryHistory({ initialEntries: [repo] });
    moveTicket(history, one, null, "k1", true);
    moveTicket(history, repo, "k1", null, true);
    expect(history.location.pathname).toBe(repo);
  });
  it("a ticket opened from a link is dismissed in place", () => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview", one] });
    moveTicket(history, repo, "k1", null, true);
    expect(history.location.pathname).toBe(repo);
    history.back();
    expect(history.location.pathname).toBe("/hub/overview");
  });
  it("flag off: every move pushes, as before", () => {
    expect(walk(false)).toEqual({ afterDismiss: repo, afterBack: all });
  });
});

describe("Work Items ‹ on the phone (R6)", () => {
  const chat = "/env-1/thread-1";
  const items = "/hub/items?thread=thread-1&env=env-1";
  /** Chat → Work Items → ‹, then browser Back. */
  const walk = (chatPath: string | null, rules: boolean) => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview", chat] });
    history.push(items);
    upFromWorkItems(history, chatPath, rules);
    const afterUp = history.location.pathname;
    history.back();
    return { afterUp, afterBack: history.location.pathname };
  };
  it("goes to the chat and Back never returns to Work Items", () => {
    expect(walk(chat, true)).toEqual({ afterUp: chat, afterBack: chat });
  });
  it("goes Home when no machine has the chat, and Back still skips Work Items", () => {
    expect(walk(null, true)).toEqual({ afterUp: "/hub/overview", afterBack: chat });
  });
  it("from Home → Ready to test, ‹ still opens the parent chat", () => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview"] });
    history.push(items);
    upFromWorkItems(history, chat, true);
    expect(history.location.pathname).toBe(chat);
  });
  it("flag off: browser Back, as before", () => {
    expect(walk(chat, false).afterUp).toBe(chat);
    const history = createMemoryHistory({ initialEntries: ["/hub/overview"] });
    history.push(items);
    upFromWorkItems(history, chat, false);
    expect(history.location.pathname).toBe("/hub/overview");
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
