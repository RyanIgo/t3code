import { describe, expect, it } from "vite-plus/test";

import { buildByRepo, buildNow, type FleetChat } from "./fleetSidebar.logic";
import type { HubSidebar } from "./fleetSidebarData";

const chat = (threadId: string, status: string, extra: Partial<FleetChat> = {}): FleetChat => ({
  key: `e1:${threadId}`,
  environmentId: "e1",
  threadId,
  status,
  unread: false,
  quiet: false,
  at: "2026-12-02T10:00:00Z",
  ...extra,
});

const apps = ["BizDev Leads", "Precon"];
const hub: HubSidebar = {
  threads: [
    {
      environmentId: "e1",
      threadId: "ticket",
      app: "Precon",
      group: "tickets",
      label: "Hot fix: Export",
      waitingFor: "approve the reply",
    },
    {
      environmentId: "e1",
      threadId: "front",
      app: "BizDev Leads",
      group: "frontend",
      label: null,
      waitingFor: null,
    },
    {
      environmentId: "e1",
      threadId: "dev",
      app: "BizDev Leads",
      group: "developer",
      label: null,
      waitingFor: null,
    },
    {
      environmentId: "e1",
      threadId: "old",
      app: "BizDev Leads",
      group: "other",
      label: null,
      waitingFor: null,
    },
    {
      environmentId: "e1",
      threadId: "busy",
      app: "BizDev Leads",
      group: "other",
      label: null,
      waitingFor: null,
    },
  ],
  waiting: [
    {
      id: "q1",
      app: "BizDev Leads",
      title: "Question: CSV",
      waitingFor: "your move",
      at: "2026-12-02T09:00:00Z",
    },
  ],
};

describe("buildNow", () => {
  it("lists what needs Rigo, most urgent first, and leaves working and settled chats out", () => {
    const entries = buildNow(
      [
        chat("dev", "ready", { unread: true }),
        chat("front", "input"),
        chat("ticket", "ready"),
        chat("busy", "working", { unread: true }),
        chat("old", "ready"),
        chat("x", "approval"),
        chat("f", "failed"),
      ],
      hub,
    );
    expect(
      entries.map((e) =>
        e.kind === "chat" ? `${e.chat.threadId}:${e.reason}` : `ticket:${e.ticket.id}`,
      ),
    ).toEqual([
      "x:approval",
      "front:question",
      "ticket:q1",
      "ticket:ticket",
      "f:failed",
      "dev:finished",
    ]);
  });

  it("leaves settled and snoozed chats out unless they ask or the hub says they wait on Rigo", () => {
    const entries = buildNow(
      [
        chat("dev", "ready", { unread: true, quiet: true }),
        chat("f", "failed", { quiet: true }),
        chat("q", "input", { quiet: true }),
        chat("front", "ready", { quiet: true }),
      ],
      {
        ...hub,
        waiting: [],
        threads: hub.threads.map((t) =>
          t.threadId === "front" ? { ...t, waitingFor: "pick" } : t,
        ),
      },
    );
    expect(entries.map((e) => (e.kind === "chat" ? e.chat.threadId : e.ticket.id))).toEqual([
      "q",
      "front",
    ]);
  });

  it("still lists T3's own questions when T3 isn't open from the hub", () => {
    expect(buildNow([chat("a", "input"), chat("b", "ready")], null)).toHaveLength(1);
  });
});

describe("buildByRepo", () => {
  it("groups each repo's chats into tickets, the three agents and other, folding finished others", () => {
    const sections = buildByRepo(
      [
        chat("ticket", "ready"),
        chat("front", "input"),
        chat("dev", "working"),
        chat("old", "ready"),
        chat("busy", "working"),
      ],
      hub,
      apps,
    );
    expect(
      sections.map((s) => [s.app, s.needsYou, s.groups.map((g) => g.group), s.done.length]),
    ).toEqual([
      ["BizDev Leads", 1, ["frontend", "developer", "other"], 1],
      ["Precon", 1, ["tickets"], 0],
    ]);
  });

  it("puts repos with nothing open last", () => {
    const sections = buildByRepo([chat("ticket", "ready")], hub, apps);
    expect(sections.map((s) => s.app)).toEqual(["Precon", "BizDev Leads"]);
  });

  it("keeps a saved order as it is, repos with nothing open too", () => {
    const sections = buildByRepo([chat("ticket", "ready")], hub, apps, true);
    expect(sections.map((s) => s.app)).toEqual(["BizDev Leads", "Precon"]);
  });

  it("shows nothing until the hub answers", () => {
    expect(buildByRepo([chat("front", "input")], null, apps)).toEqual([]);
  });
});
