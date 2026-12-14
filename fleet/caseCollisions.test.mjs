import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  caseCollisions,
  collisionMessage,
  pathCollisions,
  trackedSources,
} from "./caseCollisions.mjs";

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

  it("#116: paths equal but for case, files or folders (git ls-files | sort -f | uniq -di)", () => {
    expect(pathCollisions(["docs/A.md", "docs/a.md", "docs/b.md"])).toEqual([
      ["docs/A.md", "docs/a.md"],
    ]);
    // A folder clash is named once, not once per file under it.
    expect(pathCollisions(["Fleet/x.mjs", "fleet/x.mjs", "fleet/y.mjs"])).toEqual([
      ["Fleet", "fleet"],
    ]);
    expect(pathCollisions(["a/B.ts", "a/b.tsx", "a/c.md"])).toEqual([]);
  });

  it("#116: the message names both kinds; vendored .repos modules don't fail it", () => {
    expect(collisionMessage(["apps/a/Nav.tsx", "apps/a/nav.ts"])).toMatch(
      /same module but for case: apps\/a\/Nav.tsx \/ apps\/a\/nav.ts/,
    );
    expect(collisionMessage(["README.md", "readme.md"])).toMatch(/same path but for case/);
    expect(collisionMessage([".repos/x/Runner.ts", ".repos/x/runner.mjs"])).toBeNull();
  });

  it("#116: this whole repo has none, so a Mac checks it out and builds it", () => {
    expect(
      collisionMessage(trackedSources(NodePath.resolve(import.meta.dirname, ".."), [])),
    ).toBeNull();
  });
});
