import { describe, expect, it } from "vite-plus/test";

import { fleetHubSearch } from "./FleetHubPage";

describe("#101 item 0 on the hub's Work Items page", () => {
  it("reads item 0 (Agent asks) from the address, and no item from an empty one", () => {
    expect(fleetHubSearch({ thread: "t1", item: 0 }).item).toBe(0);
    expect(fleetHubSearch({ thread: "t1", item: "0" }).item).toBe(0);
    expect(fleetHubSearch({ thread: "t1", item: 4 }).item).toBe(4);
    expect(fleetHubSearch({ thread: "t1", item: "" }).item).toBeUndefined();
    expect(fleetHubSearch({ thread: "t1" }).item).toBeUndefined();
    expect(fleetHubSearch({ thread: "t1", item: -1 }).item).toBeUndefined();
  });
});
