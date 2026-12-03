#!/usr/bin/env node
/**
 * Tracked modules whose paths differ only in case (`FleetNav.tsx`, `fleetNav.ts`): a Mac's
 * case-insensitive disk resolves `./FleetNav` to the `.ts` one and the build fails there only.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;

/** Groups of tracked source files that one import resolves differently on Mac and Linux. */
export function caseCollisions(files) {
  const byModule = new Map();
  for (const file of files.filter((name) => SOURCE.test(name))) {
    const key = file.replace(SOURCE, "").toLowerCase();
    byModule.set(key, [...(byModule.get(key) ?? []), file]);
  }
  return [...byModule.values()].filter(
    (group) => new Set(group.map((file) => file.replace(SOURCE, ""))).size > 1,
  );
}

export function trackedSources(repo) {
  return NodeChildProcess.execFileSync("git", ["ls-files", "-z", "--", "apps", "packages"], {
    cwd: repo,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repo = process.argv[2] ?? NodePath.resolve(NodePath.dirname(process.argv[1]), "..");
  const found = caseCollisions(trackedSources(repo));
  if (found.length > 0) {
    console.error(
      `Install failed: files differ only in case and break the build on a Mac: ${found
        .map((group) => group.join(" / "))
        .join(", ")}. Rename one of each.`,
    );
    process.exit(1);
  }
}
