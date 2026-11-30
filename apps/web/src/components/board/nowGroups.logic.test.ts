import { expect, it } from "vite-plus/test";

import { behindGroup } from "./nowGroups.logic";

it("sorts what agents are doing into working, waiting, wrap-up and finished", () => {
  expect(behindGroup({ badge: "Working" })).toBe("working");
  expect(behindGroup({ badge: "Test", fold: "deploy" })).toBe("deploy");
  expect(behindGroup({ badge: "Merged", ask: "cfe-drawings#381 shipped: wrap-up next" })).toBe(
    "wrapup",
  );
  expect(behindGroup({ badge: "Landed", ask: "Already in main: wrap-up closes it" })).toBe(
    "wrapup",
  );
  expect(behindGroup({ badge: "Finished", ask: "Waiting until about Nov 30: remove #108" })).toBe(
    "waiting",
  );
  expect(behindGroup({ badge: "Finished", ask: "Parked until #293 is live" })).toBe("waiting");
  expect(behindGroup({ badge: "Finished", ask: "nothing asked" })).toBe("finished");
  expect(behindGroup({ badge: "Blocked" })).toBe("waiting");
  expect(behindGroup({ badge: "Sent" })).toBe("waiting");
});
