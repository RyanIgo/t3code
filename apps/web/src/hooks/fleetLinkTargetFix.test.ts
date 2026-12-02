import { describe, expect, it } from "vite-plus/test";

import { fleetLinkTargetFix } from "./useSettings";

function memory(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

describe("fleetLinkTargetFix", () => {
  it("flips a saved 'system' link target to the embedded browser once", () => {
    const storage = memory();
    expect(fleetLinkTargetFix({ browserLinkTarget: "system" }, storage)).toEqual({
      browserLinkTarget: "app",
    });
    // A later choice of "system" in Settings is kept.
    expect(fleetLinkTargetFix({ browserLinkTarget: "system" }, storage)).toBeNull();
  });

  it("leaves 'app' and fresh browsers alone", () => {
    expect(fleetLinkTargetFix({ browserLinkTarget: "app" }, memory())).toBeNull();
    expect(fleetLinkTargetFix(null, memory())).toBeNull();
  });
});
