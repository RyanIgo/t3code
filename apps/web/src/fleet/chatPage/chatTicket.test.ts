import { describe, expect, it } from "vite-plus/test";

import { repoHref } from "../fleetLinks";
import { chatTicketOf } from "./chatTicket";

const ticket = (overrides: Partial<Parameters<typeof chatTicketOf>[0]["tickets"][number]>) => ({
  id: "ab12cd34",
  app: "Custom portal",
  type: "issue",
  title: "Here's a prompt you can paste into a T3 agent",
  who: "Dana",
  state: "working",
  waitingFor: null,
  agent: "chat-1",
  createdAt: "",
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
      status: "Agent working",
      href: repoHref("Custom portal", "ab12cd34"),
    });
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
