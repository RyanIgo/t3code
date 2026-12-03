import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { caseCollisions, trackedSources } from "./caseCollisions.mjs";

describe("caseCollisions", () => {
  it("finds modules that differ only in case (the Mac mini's failed build)", () => {
    expect(
      caseCollisions([
        "apps/web/src/fleet/FleetNav.tsx",
        "apps/web/src/fleet/fleetNav.ts",
        "apps/web/src/fleet/fleetNav.test.ts",
        "apps/web/src/fleet/FleetHubPage.tsx",
      ]),
    ).toEqual([["apps/web/src/fleet/FleetNav.tsx", "apps/web/src/fleet/fleetNav.ts"]]);
  });

  it("allows the same name with another extension and the same case", () => {
    expect(caseCollisions(["apps/a/Nav.ts", "apps/a/Nav.tsx", "apps/a/Nav.md"])).toEqual([]);
  });

  it("this repo has none, so it builds on a Mac", () => {
    expect(caseCollisions(trackedSources(NodePath.resolve(import.meta.dirname, "..")))).toEqual([]);
  });
});
