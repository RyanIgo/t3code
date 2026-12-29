import { describe, expect, it } from "vite-plus/test";

import { itemsChangedMessage } from "./workItems";
import { agentMode, modeForRole, nextMaintenanceRun, runningMode, workLine } from "./workLine";

const at = (hours: number, minutes = 0) => new Date(2026, 11, 28, hours, minutes);

describe("work line by chat type (#239)", () => {
  it("a typed chat runs as Realtime, a plain or ticket chat as Hands-on", () => {
    expect(runningMode("developer")).toBe("realtime");
    expect(runningMode("support")).toBe("realtime");
    expect(runningMode(null)).toBe("handson");
  });

  it("a type change stores the matching word, but never unpauses", () => {
    expect(modeForRole("frontend", "handson")).toBe("realtime");
    expect(modeForRole(null, "realtime")).toBe("handson");
    expect(modeForRole("maintenance", "realtime")).toBeNull();
    expect(modeForRole("frontend", "later")).toBeNull();
    expect(modeForRole(null, "later")).toBeNull();
  });

  it("maintenance's next run is the next 5:00 am or 5:00 pm", () => {
    expect(nextMaintenanceRun(at(3))).toEqual(at(5));
    expect(nextMaintenanceRun(at(5))).toEqual(at(17));
    expect(nextMaintenanceRun(at(12, 30))).toEqual(at(17));
    expect(nextMaintenanceRun(at(18))).toEqual(new Date(2026, 11, 29, 5));
  });

  it("each type says how it works; the developer shows a check-in only when there is one", () => {
    const now = at(9);
    expect(workLine("frontend", { checkIn: null, now })?.how).toMatch(/works with you/);
    expect(workLine("developer", { checkIn: "12:30", now })?.next).toBe("next check-in 12:30");
    expect(workLine("developer", { checkIn: null, now })?.next).toBeNull();
    expect(workLine("maintenance", { checkIn: null, now })?.next).toMatch(/^next run 5:00/);
    expect(workLine("support", { checkIn: null, now })?.type).toBe("Support");
    expect(workLine(null, { checkIn: "12:30", now })).toBeNull();
  });
});

describe("typed chats still stored as Hands-on work as Realtime (#239)", () => {
  it("reads a typed chat's Hands-on as Realtime; paused and untyped chats keep theirs", () => {
    expect(agentMode("developer", "handson")).toBe("realtime");
    expect(agentMode("support", "handson")).toBe("realtime");
    expect(agentMode("frontend", "later")).toBe("later");
    expect(agentMode(null, "handson")).toBe("handson");
    expect(agentMode(undefined, "handson")).toBe("handson");
    expect(agentMode(null, "realtime")).toBe("realtime");
  });

  it("tells the agent the Realtime words, the same text the hub sends", () => {
    const items = [{ number: 1, title: "Fix header", unread: ["new item"], stashed: false }];
    expect(itemsChangedMessage(items, agentMode("maintenance", "handson"))).toContain("Realtime:");
    expect(itemsChangedMessage(items, agentMode(null, "handson"))).toContain("Hands-on:");
  });
});
