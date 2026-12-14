import { describe, expect, it } from "vite-plus/test";

import { HUB_FLAG_IDS, hubFlagOn, hubFlags } from "./hubFlags.mjs";

describe("hub release flags", () => {
  const id = HUB_FLAG_IDS.deployPassedOnly;
  const file = (stage) => ({ flags: { [id]: { stage } } });

  it("on in a preview hub; on live only once a batch moved it to me or everyone", () => {
    expect(hubFlagOn(id, { environment: "preview", flags: file("dev") })).toBe(true);
    expect(hubFlagOn(id, { environment: "live", flags: file("dev") })).toBe(false);
    expect(hubFlagOn(id, { environment: "live", flags: null })).toBe(false);
    expect(hubFlagOn(id, { environment: "live", flags: file("me") })).toBe(true);
    expect(hubFlagOn(id, { environment: "live", flags: file("everyone") })).toBe(true);
  });

  it("HUB_FLAG_<id>=on|off overrides", () => {
    expect(
      hubFlags({ environment: "live", env: { [`HUB_FLAG_${id}`]: "on" } }).deployPassedOnly,
    ).toBe(true);
    expect(
      hubFlags({ environment: "preview", env: { [`HUB_FLAG_${id}`]: "off" } }).deployPassedOnly,
    ).toBe(false);
  });
});
