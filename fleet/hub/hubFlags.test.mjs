import { describe, expect, it } from "vite-plus/test";

import { hubFlagOn, hubFlags } from "./hubFlags.mjs";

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

  it("with no hub flags in flight, the hub reports none", () => {
    expect(hubFlags({ environment: "preview", env: {} })).toEqual({});
  });
});
