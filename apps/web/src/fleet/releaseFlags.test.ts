import { describe, expect, it } from "vite-plus/test";

import { FLAG_STAGES, flagOn, parseFlags, RELEASE_FLAGS } from "./releaseFlags";

describe("release flags", () => {
  it("turns a flag on by stage: dev builds see everything, Me is the owner only", () => {
    const live = { devBuild: false, owner: false };
    const owner = { devBuild: false, owner: true };
    expect(flagOn("dev", live)).toBe(false);
    expect(flagOn("dev", owner)).toBe(false);
    expect(flagOn("dev", { devBuild: true, owner: false })).toBe(true);
    expect(flagOn("me", live)).toBe(false);
    expect(flagOn("me", owner)).toBe(true);
    expect(flagOn("everyone", live)).toBe(true);
    expect(flagOn(undefined, { devBuild: true, owner: true })).toBe(false);
  });

  it("reads a malformed stage as Dev, so it stays hidden on live", () => {
    const flags = parseFlags({ flags: { a: { stage: "ship-it" }, b: { stage: "me", what: "B" } } });
    expect(flags.get("a")?.stage).toBe("dev");
    expect(flags.get("b")).toMatchObject({ stage: "me", what: "B", item: null });
    expect(parseFlags(null).size).toBe(0);
  });

  it("knows the repo's flags file", () => {
    const stages = FLAG_STAGES.map((stage) => stage.id);
    expect(RELEASE_FLAGS.size).toBeGreaterThan(0);
    for (const flag of RELEASE_FLAGS.values()) expect(stages).toContain(flag.stage);
  });
});
