import { describe, expect, it } from "@effect/vitest";

import { chatStateKey } from "./FleetHubReporter.ts";
import { eventName, isWakeEvent } from "./FleetHubWake.ts";
import { serverFlagOn } from "./fleetReleaseFlags.ts";

const at = (ms: number) => ({ epochMilliseconds: ms });
const chat = {
  id: "t1",
  title: "Chat",
  status: "running",
  activityRunStatus: "running",
  blockedOnThreadWait: false,
  pendingRuntimeRequest: null,
  latestRunStartedAt: at(1),
  latestRunCompletedAt: null,
  archivedAt: null,
  updatedAt: at(5),
};

describe("chatStateKey", () => {
  it("ignores a streaming reply moving updatedAt", () => {
    const moved: ReadonlyArray<typeof chat> = [{ ...chat, updatedAt: at(9) }];
    expect(chatStateKey(moved)).toBe(chatStateKey([chat]));
  });

  it("changes when a chat stops, waits on Rigo, is renamed or archived", () => {
    const key = chatStateKey([chat]);
    expect(chatStateKey([{ ...chat, status: "idle", latestRunCompletedAt: at(2) }])).not.toBe(key);
    expect(chatStateKey([{ ...chat, pendingRuntimeRequest: { kind: "question" } }])).not.toBe(key);
    expect(chatStateKey([{ ...chat, title: "Renamed" }])).not.toBe(key);
    expect(chatStateKey([{ ...chat, archivedAt: at(3) }])).not.toBe(key);
    expect(chatStateKey([chat, { ...chat, id: "t2" }])).not.toBe(key);
  });
});

describe("hub event lines", () => {
  it("reads the event name", () => {
    expect(eventName("event: status")).toBe("status");
    expect(eventName("data: {}")).toBeNull();
    expect(eventName(": beat")).toBeNull();
  });

  it("checks for wakes on notes saves, status changes and (re)connecting only", () => {
    expect(isWakeEvent("event: desknotes")).toBe(true);
    expect(isWakeEvent("event: status")).toBe(true);
    expect(isWakeEvent("event: hello")).toBe(true);
    expect(isWakeEvent("event: sheets")).toBe(false);
    expect(isWakeEvent('data: {"event":"status"}')).toBe(false);
  });
});

describe("serverFlagOn", () => {
  const file = (stage: unknown) => ({ flags: { f: { stage } } });
  it("Dev is on only for a dev server", () => {
    expect(serverFlagOn(file("dev"), "f", { devBuild: true })).toBe(true);
    expect(serverFlagOn(file("dev"), "f", { devBuild: false })).toBe(false);
  });
  it("Me and Everyone are on for every machine", () => {
    expect(serverFlagOn(file("me"), "f", { devBuild: false })).toBe(true);
    expect(serverFlagOn(file("everyone"), "f", { devBuild: false })).toBe(true);
  });
  it("an unknown or malformed flag is off", () => {
    expect(serverFlagOn(file("dev"), "other", { devBuild: true })).toBe(false);
    expect(serverFlagOn(file("bogus"), "f", { devBuild: true })).toBe(false);
    expect(serverFlagOn(null, "f", { devBuild: true })).toBe(false);
  });
});
