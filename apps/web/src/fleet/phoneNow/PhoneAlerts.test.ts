import { describe, expect, it } from "vite-plus/test";

import { keyBytes, needsHomeScreen } from "./PhoneAlerts";

describe("phone alerts (#55)", () => {
  it("asks an iPhone page to be added to the Home Screen first", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
    expect(needsHomeScreen(iphone, false)).toBe(true);
    expect(needsHomeScreen(iphone, true)).toBe(false);
    expect(needsHomeScreen("Mozilla/5.0 (Linux; Android 15) Chrome/131", false)).toBe(false);
  });

  it("turns the hub's base64url key into bytes", () => {
    expect([...keyBytes("BAEC_w")]).toEqual([4, 1, 2, 255]);
  });
});
