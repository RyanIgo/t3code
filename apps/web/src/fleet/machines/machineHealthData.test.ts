import type { ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { machineHealth } from "./machineHealthData";

const NOW = Date.parse("2026-12-02T12:00:00Z");

function provider(over: Record<string, unknown>): ServerProvider {
  return {
    instanceId: "claude",
    driver: "claude",
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    usageLimits: {
      checkedAt: "2026-12-02T11:00:00Z",
      windows: [
        { id: "five_hour", kind: "session", label: "Session", usedPercent: 42 },
        { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 10 },
      ],
    },
    ...over,
  } as unknown as ServerProvider;
}

describe("machineHealth", () => {
  it("is fine with a signed-in account under its limits", () => {
    const health = machineHealth([provider({})], null, NOW);
    expect(health.level).toBe("ok");
    expect(health.peak).toBe(42);
    expect(health.accounts[0]).toMatchObject({ name: "Claude", signedIn: true, weekly: 10 });
  });

  it("names the signed-in account and its plan", () => {
    const health = machineHealth(
      [
        provider({
          auth: { status: "authenticated", email: "a@example.com", label: "Claude Max" },
        }),
      ],
      null,
      NOW,
    );
    expect(health.accounts[0]).toMatchObject({ email: "a@example.com", plan: "Claude Max" });
  });

  it("warns a week before the Claude login runs out, and is bad after", () => {
    const day = 86_400_000;
    expect(machineHealth([provider({})], null, NOW, NOW + 30 * day).level).toBe("ok");
    expect(machineHealth([provider({})], null, NOW, NOW + 5 * day).problems).toEqual([
      "Claude login runs out in 5 day(s)",
    ]);
    expect(machineHealth([provider({})], null, NOW, NOW - day).level).toBe("bad");
  });

  it("is bad when an account is signed out", () => {
    const health = machineHealth([provider({ auth: { status: "unauthenticated" } })], null, NOW);
    expect(health.level).toBe("bad");
    expect(health.problems).toEqual(["Claude is signed out"]);
  });

  it("warns near a limit and when the sign-in to the machine ends soon", () => {
    const busy = provider({
      usageLimits: {
        checkedAt: "x",
        windows: [{ id: "five_hour", kind: "session", label: "Session", usedPercent: 85 }],
      },
    });
    const health = machineHealth([busy], NOW + 2 * 86_400_000, NOW);
    expect(health.level).toBe("warn");
    expect(health.problems).toHaveLength(2);
  });

  it("ignores disabled accounts and model-only limits", () => {
    const off = provider({ enabled: false, auth: { status: "unauthenticated" } });
    const scoped = provider({
      usageLimits: {
        checkedAt: "x",
        windows: [
          { id: "w", kind: "weekly", label: "Fable", usedPercent: 100, modelIds: ["fable"] },
        ],
      },
    });
    const health = machineHealth([off, scoped], null, NOW);
    expect(health.level).toBe("ok");
    expect(health.accounts).toHaveLength(1);
  });
});
