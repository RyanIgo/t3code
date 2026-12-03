import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import { lastOpenedChat } from "./lastOpenedChat";

const chat = (id: string, over: Partial<EnvironmentThreadShell> = {}) =>
  ({ environmentId: "env", id, archivedAt: null, ...over }) as never;

describe("lastOpenedChat", () => {
  it("picks the newest visit, skipping archived and never-opened chats", () => {
    const threads = [
      chat("a", { lastVisitedAt: "2026-12-01T10:00:00Z" }),
      chat("b", { lastVisitedAt: "2026-12-02T10:00:00Z", archivedAt: "2026-12-02T11:00:00Z" }),
      chat("c"),
      chat("d", { lastVisitedAt: "2026-12-01T12:00:00Z" }),
    ];
    expect(lastOpenedChat(threads, {})?.id).toBe("d");
  });
  it("uses this browser's visits when the server has none, and null when nothing was opened", () => {
    const threads = [chat("a"), chat("b")];
    expect(
      lastOpenedChat(threads, {
        [scopedThreadKey(scopeThreadRef("env" as never, "b" as never))]: "2026-12-02T09:00:00Z",
      })?.id,
    ).toBe("b");
    expect(lastOpenedChat([chat("c")], {})).toBeNull();
  });
});
