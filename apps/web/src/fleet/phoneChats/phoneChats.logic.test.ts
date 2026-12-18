import { describe, expect, it } from "vite-plus/test";

import type { HubSidebar } from "../sidebar/fleetSidebarData";
import type { FleetChat } from "../sidebar/fleetSidebar.logic";
import { phoneChatList } from "./phoneChats.logic";

const recentChats = (list: FleetChat[], hub: HubSidebar | null, limit?: number) =>
  phoneChatList(list, hub, [], limit).recent;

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

describe("phoneChatList pinned", () => {
  const chats = [
    chat("a", "2026-12-18T10:00:00Z"),
    chat("b", "2026-12-18T12:00:00Z"),
    chat("c", "2026-12-18T11:00:00Z"),
  ];

  it("puts pinned chats first in pin order and leaves them out of recent", () => {
    const list = phoneChatList(chats, hub, [
      { environmentId: "env", threadId: "c" },
      { environmentId: "env", threadId: "a" },
    ]);
    expect(list.pinned.map((entry) => entry.threadId)).toEqual(["c", "a"]);
    expect(list.recent.map((entry) => entry.threadId)).toEqual(["b"]);
  });

  it("skips a pin this phone has no chat for", () => {
    const list = phoneChatList(chats, hub, [{ environmentId: "other", threadId: "a" }]);
    expect(list.pinned).toEqual([]);
    expect(list.recent).toHaveLength(3);
  });
});
