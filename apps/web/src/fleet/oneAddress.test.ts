import { describe, expect, it } from "vite-plus/test";

import { fleetHubSearch, withoutAgentAsks } from "./FleetHubPage";
import { flagOn, RELEASE_FLAGS } from "./releaseFlags";
import { ONE_ADDRESS_FLAG } from "../components/review/reviewWindow";

// Review and links, one address for every chat, item and repo, behind its release flag.
describe("#101 release flag", () => {
  it("is registered at Dev, so live keeps today's behavior until a release batch", () => {
    const flag = RELEASE_FLAGS.get(ONE_ADDRESS_FLAG);
    expect(flag?.stage).toBe("dev");
    expect(flagOn(flag?.stage, { devBuild: false, owner: true })).toBe(false);
    expect(flagOn(flag?.stage, { devBuild: true, owner: false })).toBe(true);
  });
});

describe("#101 item 0 on the hub's Work Items page", () => {
  it("reads item 0 (Agent asks) from the address, and no item from an empty one", () => {
    expect(fleetHubSearch({ thread: "t1", item: 0 }).item).toBe(0);
    expect(fleetHubSearch({ thread: "t1", item: "0" }).item).toBe(0);
    expect(fleetHubSearch({ thread: "t1", item: 4 }).item).toBe(4);
    expect(fleetHubSearch({ thread: "t1", item: "" }).item).toBeUndefined();
    expect(fleetHubSearch({ thread: "t1" }).item).toBeUndefined();
    expect(fleetHubSearch({ thread: "t1", item: -1 }).item).toBeUndefined();
  });

  it("with the flag off drops item 0 as before, and keeps other items", () => {
    expect(withoutAgentAsks({ thread: "t1", item: 0 })).toEqual({ thread: "t1" });
    expect(withoutAgentAsks({ thread: "t1", item: 4 })).toEqual({ thread: "t1", item: 4 });
  });
});
