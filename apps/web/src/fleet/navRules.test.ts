import { describe, expect, it } from "vite-plus/test";

import { createMemoryHistory } from "@tanstack/react-router";

import { columnSearch, historyFor, moveTicket, upFromWorkItems } from "./navRules";

describe("Close on Home (R6)", () => {
  it("replaces the address, so Back never reopens", () => {
    expect(historyFor("close")).toBe("replace");
    expect(historyFor("open")).toBe("push");
  });
});

describe("a repo page's ticket panel in history (R6)", () => {
  const repo = "/repos/cfe-drawings";
  const all = `${repo}/tickets/all`;
  const one = `${repo}/tickets/k1`;
  /** Repo → All tickets → a ticket → "All tickets" in it → dismiss, then Back. */
  const walk = () => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview", repo] });
    moveTicket(history, all, null, "all");
    moveTicket(history, one, "all", "k1");
    moveTicket(history, all, "k1", "all");
    moveTicket(history, repo, "all", null);
    const afterDismiss = history.location.pathname;
    history.back();
    return { afterDismiss, afterBack: history.location.pathname };
  };
  it("dismiss lands on the repo and Back leaves it, never reopening a ticket", () => {
    expect(walk()).toEqual({ afterDismiss: repo, afterBack: "/hub/overview" });
  });
  it("a ticket's ‹ (dismiss) goes to the repo, not the list", () => {
    const history = createMemoryHistory({ initialEntries: [repo] });
    moveTicket(history, one, null, "k1");
    moveTicket(history, repo, "k1", null);
    expect(history.location.pathname).toBe(repo);
  });
  it("a ticket opened from a link is dismissed in place", () => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview", one] });
    moveTicket(history, repo, "k1", null);
    expect(history.location.pathname).toBe(repo);
    history.back();
    expect(history.location.pathname).toBe("/hub/overview");
  });
});

describe("Work Items ‹ on the phone (R6)", () => {
  const chat = "/env-1/thread-1";
  const items = "/hub/items?thread=thread-1&env=env-1";
  /** Chat → Work Items → ‹, then browser Back. */
  const walk = (chatPath: string | null) => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview", chat] });
    history.push(items);
    upFromWorkItems(history, chatPath);
    const afterUp = history.location.pathname;
    history.back();
    return { afterUp, afterBack: history.location.pathname };
  };
  it("goes to the chat and Back never returns to Work Items", () => {
    expect(walk(chat)).toEqual({ afterUp: chat, afterBack: chat });
  });
  it("goes Home when no machine has the chat, and Back still skips Work Items", () => {
    expect(walk(null)).toEqual({ afterUp: "/hub/overview", afterBack: chat });
  });
  it("from Home → Ready to test, ‹ still opens the parent chat", () => {
    const history = createMemoryHistory({ initialEntries: ["/hub/overview"] });
    history.push(items);
    upFromWorkItems(history, chat);
    expect(history.location.pathname).toBe(chat);
  });
});

describe("the computer's column marks what is open", () => {
  const items: { readonly open?: string; thread: string; item: number } = { thread: "t1", item: 3 };
  it("marks a chat's Work Items on /hub/items, and the home's own address", () => {
    expect(columnSearch("/hub/items", items)).toEqual({ ...items, open: "items" });
    expect(columnSearch("/hub/overview", { open: "steer" })).toEqual({ open: "steer" });
  });
  it("marks nothing elsewhere", () => {
    expect(columnSearch("/repos/x", { open: "steer" })).toEqual({});
  });
});
