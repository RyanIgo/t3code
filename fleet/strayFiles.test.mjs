import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { failureText } from "./failureText.mjs";
import { shadowingFiles, strayMessage } from "./strayFiles.mjs";

describe("shadowingFiles", () => {
  it("finds an untracked .ts beside a tracked .tsx (the Mac mini's failed build)", () => {
    const tracked = [
      "apps/web/src/fleet/FleetNav.tsx",
      "apps/web/src/fleet/machines/MachineHealth.tsx",
      "apps/web/src/fleet/FleetHubPage.tsx",
    ];
    const untracked = [
      "apps/web/src/fleet/machines/MachineHealth.ts",
      "apps/web/src/fleet/FleetNav.ts",
      "apps/web/src/fleet/notes.md",
      "apps/web/src/fleet/NewThing.tsx",
    ];
    expect(shadowingFiles(tracked, untracked)).toEqual([
      "apps/web/src/fleet/FleetNav.ts",
      "apps/web/src/fleet/machines/MachineHealth.ts",
    ]);
  });

  it("leaves new untracked files and non-source files alone", () => {
    expect(
      shadowingFiles(["apps/web/src/a.tsx"], ["apps/web/src/b.ts", "apps/web/src/a.md"]),
    ).toEqual([]);
  });

  it("names every file in the one line the Machines page shows", () => {
    const message = strayMessage(["apps/web/src/fleet/FleetNav.ts", "apps/web/src/x.ts"]);
    const shown = failureText({ stderr: message });
    expect(shown).toContain("apps/web/src/fleet/FleetNav.ts");
    expect(shown).toContain("apps/web/src/x.ts");
  });

  it("stops the install in a checkout with a stray file", () => {
    const repo = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "stray-"));
    const git = (...args) => NodeChildProcess.execFileSync("git", args, { cwd: repo });
    git("init", "-q");
    NodeFS.mkdirSync(NodePath.join(repo, "apps/web/src"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(repo, "apps/web/src/Nav.tsx"), "export const A = 1;\n");
    git("add", ".");
    const script = NodePath.join(import.meta.dirname, "strayFiles.mjs");
    const run = () =>
      NodeChildProcess.spawnSync(process.execPath, [script, repo], { encoding: "utf8" });
    expect(run().status).toBe(0);
    NodeFS.writeFileSync(NodePath.join(repo, "apps/web/src/Nav.ts"), "export {};\n");
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("apps/web/src/Nav.ts");
    NodeFS.rmSync(repo, { recursive: true, force: true });
  });
});
