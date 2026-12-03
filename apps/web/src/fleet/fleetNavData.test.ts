import { describe, expect, it } from "vite-plus/test";

import { parseFleetNav } from "./fleetNavData";

describe("parseFleetNav", () => {
  it("keeps the hub's pages and drops anything that isn't one", () => {
    expect(
      parseFleetNav({
        items: [
          { id: "repos", path: "/fleet/repos", label: "Your repos", icon: "repos" },
          { id: "away", path: "https://elsewhere.example/x", label: "Away" },
        ],
      }),
    ).toEqual([{ id: "repos", path: "/fleet/repos", label: "Your repos", icon: "repos" }]);
  });

  it("is empty when the answer isn't the hub's list", () => {
    expect(parseFleetNav({ error: "not a hub" })).toEqual([]);
    expect(parseFleetNav(null)).toEqual([]);
  });
});
