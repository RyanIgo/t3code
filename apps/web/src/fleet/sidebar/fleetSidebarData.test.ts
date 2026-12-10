import { describe, expect, it } from "vite-plus/test";

import { fleetChatOf, type HubSidebar } from "./fleetSidebarData";

const hub: HubSidebar = {
  repos: [{ app: "Precon", repo: "cfevans/precon" }],
  threads: [
    {
      environmentId: "e1",
      threadId: "t-front",
      app: "Precon",
      group: "frontend",
      label: null,
      waitingFor: null,
    },
  ],
  waiting: [],
  ticketChats: [{ threadId: "t-ticket", app: "Precon", label: "Hot fix: Export drops alternates" }],
};

describe("fleetChatOf", () => {
  it("finds a listed chat", () => {
    expect(fleetChatOf(hub, "e1", "t-front")?.group).toBe("frontend");
  });

  it("finds a listed chat reported under another environment id", () => {
    expect(fleetChatOf(hub, "e9", "t-front")?.app).toBe("Precon");
  });

  it("still knows a ticket's chat the hub doesn't list (settled, snoozed, not reported)", () => {
    expect(fleetChatOf(hub, "e1", "t-ticket")).toEqual({
      environmentId: "e1",
      threadId: "t-ticket",
      app: "Precon",
      group: "tickets",
      label: "Hot fix: Export drops alternates",
      waitingFor: null,
    });
  });

  it("is null for an unknown chat, off the hub, or on an older hub without ticket chats", () => {
    expect(fleetChatOf(hub, "e1", "t-none")).toBeNull();
    expect(fleetChatOf(null, "e1", "t-front")).toBeNull();
    const { ticketChats: _, ...older } = hub;
    expect(fleetChatOf(older, "e1", "t-ticket")).toBeNull();
  });
});
