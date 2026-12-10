import { describe, expect, it } from "vite-plus/test";

import { repoHref } from "../fleetLinks";
import { chatTicketOf, chatTicketPlacement } from "./chatTicket";

const ticket = (overrides: Partial<Parameters<typeof chatTicketOf>[0]["tickets"][number]>) => ({
  id: "ab12cd34",
  app: "Custom portal",
  type: "issue",
  title: "Here's a prompt you can paste into a T3 agent",
  who: "Dana",
  state: "working",
  waitingFor: null,
  agent: "chat-1",
  createdAt: "2026-12-09T10:00:00Z",
  updatedAt: "",
  ...overrides,
});

describe("chatTicketOf", () => {
  it("names the ticket a chat was started for, with its type, asker, status and page", () => {
    expect(chatTicketOf({ tickets: [ticket({})] }, "chat-1")).toEqual({
      id: "ab12cd34",
      type: "Issue",
      title: "Here's a prompt you can paste into a T3 agent",
      who: "Dana",
      askedAt: "2026-12-09T10:00:00Z",
      status: "Agent working",
      href: repoHref("Custom portal", "ab12cd34"),
      issue: null,
      resolution: null,
      procore: null,
      notes: [],
    });
  });

  it("carries the summaries that exist, trimmed, and leaves the blank ones out", () => {
    const summary = { issue: " Export drops alternates ", resolution: "  ", procore: null };
    expect(chatTicketOf({ tickets: [ticket({ summary })] }, "chat-1")).toMatchObject({
      issue: "Export drops alternates",
      resolution: null,
      procore: null,
    });
  });

  it("lists the latest few updates and messages, newest first, without drafts", () => {
    const steps = [
      { text: "Found the cause", at: "2026-12-09T11:00:00Z" },
      { text: "Fix on a branch", at: "2026-12-09T13:00:00Z" },
      { text: "   ", at: "2026-12-09T15:00:00Z" },
    ];
    const messages = [
      { from: "them", text: "It drops alternates", at: "2026-12-09T10:00:00Z" },
      { from: "draft", text: "Old draft reply", at: "2026-12-09T14:00:00Z" },
      { from: "sent", text: "On it", at: "2026-12-09T12:00:00Z" },
      { from: "them", text: "Still broken?", at: "2026-12-09T09:00:00Z" },
    ];
    expect(chatTicketOf({ tickets: [ticket({ steps, messages })] }, "chat-1")?.notes).toEqual([
      { from: "Update", text: "Fix on a branch", at: "2026-12-09T13:00:00Z" },
      { from: "Sent", text: "On it", at: "2026-12-09T12:00:00Z" },
      { from: "Update", text: "Found the cause", at: "2026-12-09T11:00:00Z" },
      { from: "Dana", text: "It drops alternates", at: "2026-12-09T10:00:00Z" },
    ]);
  });

  it("uses the hub's names for each ticket type and status", () => {
    const of = (type: string, state: string) =>
      chatTicketOf({ tickets: [ticket({ type, state })] }, "chat-1");
    expect(of("hotfix", "you")).toMatchObject({ type: "Hot fix", status: "Waiting on you" });
    expect(of("question", "them")).toMatchObject({ type: "Question", status: "Waiting on them" });
    expect(of("request", "open")).toMatchObject({ type: "Request", status: "Open" });
    expect(of("other", "paused")).toMatchObject({ type: "other", status: "paused" });
  });

  it("is null for a chat no open ticket names as its agent", () => {
    expect(chatTicketOf({ tickets: [ticket({})] }, "chat-2")).toBeNull();
    expect(chatTicketOf({ tickets: [ticket({ state: "closed" })] }, "chat-1")).toBeNull();
    expect(chatTicketOf({ tickets: [] }, "chat-1")).toBeNull();
  });

  it("picks the open ticket when the chat also worked a closed one", () => {
    const tickets = [ticket({ id: "old", state: "closed" }), ticket({ id: "new" })];
    expect(chatTicketOf({ tickets }, "chat-1")?.id).toBe("new");
  });
});

describe("chatTicketPlacement", () => {
  const at = (isTicketChat: boolean, detailsMode: "inline" | "popover", detailsOpen: boolean) =>
    chatTicketPlacement({ isTicketChat, detailsMode, detailsOpen });

  it("puts the ticket at the top of the details box when it is open beside the chat", () => {
    expect(at(true, "inline", true)).toBe("details");
  });

  it("gives the ticket the box's place when the box is closed", () => {
    expect(at(true, "inline", false)).toBe("column");
  });

  it("shows a Ticket chip when the window is too narrow for the box, open or not", () => {
    expect(at(true, "popover", false)).toBe("chip");
    expect(at(true, "popover", true)).toBe("chip");
  });

  it("shows nothing extra on a chat that isn't a ticket's", () => {
    expect(at(false, "inline", true)).toBe("none");
    expect(at(false, "inline", false)).toBe("none");
    expect(at(false, "popover", false)).toBe("none");
  });
});
