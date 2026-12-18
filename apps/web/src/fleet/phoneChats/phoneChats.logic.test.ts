import { describe, expect, it } from "vite-plus/test";

import type { HubSidebar } from "../sidebar/fleetSidebarData";
import type { FleetChat } from "../sidebar/fleetSidebar.logic";
import { recentChats } from "./phoneChats.logic";

const chat = (threadId: string, at: string, status = "ready", quiet = false): FleetChat => ({
  key: `env:${threadId}`,
  environmentId: "env",
  threadId,
  status,
  unread: false,
  quiet,
  at,
});

const hub: HubSidebar = {
  threads: [
    {
      environmentId: "env",
      threadId: "a",
      app: "Drawings",
      group: "frontend",
      label: null,
      waitingFor: null,
    },
    {
      environmentId: "env",
      threadId: "b",
      app: "Precon",
      group: "developer",
      label: null,
      waitingFor: "Rigo's marks",
    },
  ],
  waiting: [],
};

describe("recentChats", () => {
  it("lists chats newest first, each with its repo", () => {
    const list = recentChats(
      [chat("a", "2026-12-18T10:00:00Z"), chat("b", "2026-12-18T12:00:00Z")],
      hub,
    );
    expect(list.map((entry) => [entry.threadId, entry.app])).toEqual([
      ["b", "Precon"],
      ["a", "Drawings"],
    ]);
  });

  it("badges a chat waiting on him over one that is working", () => {
    const list = recentChats(
      [
        chat("a", "2026-12-18T10:00:00Z", "working"),
        chat("b", "2026-12-18T11:00:00Z"),
        chat("c", "2026-12-18T12:00:00Z", "approval"),
        chat("d", "2026-12-18T09:00:00Z"),
      ],
      hub,
    );
    expect(Object.fromEntries(list.map((entry) => [entry.threadId, entry.badge]))).toEqual({
      a: "working",
      b: "waiting",
      c: "waiting",
      d: null,
    });
  });

  it("keeps a chat the hub hasn't placed, without a repo", () => {
    expect(recentChats([chat("z", "2026-12-18T10:00:00Z")], null)).toEqual([
      expect.objectContaining({ threadId: "z", app: null, badge: null }),
    ]);
  });

  it("caps the list", () => {
    const many = Array.from({ length: 5 }, (_, n) => chat(`t${n}`, `2026-12-1${n}T10:00:00Z`));
    expect(recentChats(many, hub, 3).map((entry) => entry.threadId)).toEqual(["t4", "t3", "t2"]);
  });
});
