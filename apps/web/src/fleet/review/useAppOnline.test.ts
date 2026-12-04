import { describe, expect, it } from "vite-plus/test";

import { APP_ACTION_TIMEOUT_MS, appActionPhase } from "./useAppOnline";

describe("appActionPhase", () => {
  const start = { kind: "start" as const, at: 0 };
  const stop = { kind: "stop" as const, at: 0 };

  it("is done once the light shows the asked-for state", () => {
    expect(appActionPhase(start, "online", 5_000)).toBe("done");
    expect(appActionPhase(stop, "offline", 5_000)).toBe("done");
  });

  it("waits while the agent works, until the timeout", () => {
    expect(appActionPhase(start, "offline", 60_000, { working: true })).toBe("waiting");
    expect(appActionPhase(stop, "online", 60_000)).toBe("waiting");
    expect(appActionPhase(start, "offline", APP_ACTION_TIMEOUT_MS)).toBe("stalled");
  });

  it("stops waiting when the agent went idle without doing it", () => {
    expect(appActionPhase(start, "offline", 10_000, { working: false })).toBe("waiting");
    expect(appActionPhase(start, "offline", 25_000, { working: false })).toBe("stalled");
  });
});
