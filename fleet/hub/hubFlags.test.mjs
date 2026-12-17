import { describe, expect, it } from "vite-plus/test";

import { HUB_FLAG_IDS, hubFlagOn, hubFlags, SHIPPED_FLAGS } from "./hubFlags.mjs";

describe("hub release flags", () => {
  const id = "0123456789ab";
  const file = (stage) => ({ flags: { [id]: { stage } } });

  it("on in a preview hub; on live only once a batch moved it to me or everyone", () => {
    expect(hubFlagOn(id, { environment: "preview", flags: file("dev") })).toBe(true);
    expect(hubFlagOn(id, { environment: "live", flags: file("dev") })).toBe(false);
    expect(hubFlagOn(id, { environment: "live", flags: null })).toBe(false);
    expect(hubFlagOn(id, { environment: "live", flags: file("me") })).toBe(true);
    expect(hubFlagOn(id, { environment: "live", flags: file("everyone") })).toBe(true);
  });

  it("HUB_FLAG_<id>=on|off overrides", () => {
    expect(hubFlagOn(id, { environment: "live", override: "on" })).toBe(true);
    expect(hubFlagOn(id, { environment: "preview", override: "off" })).toBe(false);
  });

  it("reports every hub flag by key: on in a preview hub, dark live while at dev", () => {
    const keys = Object.keys(HUB_FLAG_IDS);
    const atDev = {
      flags: Object.fromEntries(Object.values(HUB_FLAG_IDS).map((f) => [f, { stage: "dev" }])),
    };
    expect(hubFlags({ environment: "preview", env: {} })).toEqual({
      ...SHIPPED_FLAGS,
      ...Object.fromEntries(keys.map((key) => [key, true])),
    });
    expect(hubFlags({ environment: "live", flags: atDev, env: {} })).toEqual({
      ...SHIPPED_FLAGS,
      ...Object.fromEntries(keys.map((key) => [key, false])),
    });
  });

  it("still tells older desk tools the rolling release is on", () => {
    expect(hubFlags({ environment: "live", flags: null }).nextRelease).toBe(true);
  });
});
