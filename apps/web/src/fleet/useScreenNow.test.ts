import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { minuteToDate } from "./useScreenNow";
import { timeAgo } from "./workItems/workItems";

describe("minuteToDate (#186)", () => {
  beforeEach(() => void vi.stubEnv("TZ", "America/New_York"));
  afterEach(() => void vi.unstubAllEnvs());

  // Rigo, 16 Dec: a chat active minutes before read "5 h ago" on a phone in New York.
  it("reads the minute clock as UTC, whatever the device's time zone", () => {
    const now = minuteToDate("2026-12-16T12:53");
    expect(now.toISOString()).toBe("2026-12-16T12:53:00.000Z");
    expect(timeAgo("2026-12-16T12:50:00.000Z", now)).toBe("3 min ago");
  });
});
