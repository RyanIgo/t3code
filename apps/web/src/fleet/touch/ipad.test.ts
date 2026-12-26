import { describe, expect, it } from "vite-plus/test";

import { isTabletScreen } from "./ipad";

describe("isTabletScreen", () => {
  it("is an iPad whatever its window's width: Split View keeps the screen's size", () => {
    expect(isTabletScreen({ width: 1032, height: 1376 }, true)).toBe(true);
    expect(isTabletScreen({ width: 1376, height: 1032 }, true)).toBe(true);
    expect(isTabletScreen({ width: 834, height: 1194 }, true)).toBe(true);
  });

  it("is not a phone, nor a computer with a mouse", () => {
    expect(isTabletScreen({ width: 390, height: 844 }, true)).toBe(false);
    expect(isTabletScreen({ width: 1440, height: 900 }, false)).toBe(false);
  });
});
