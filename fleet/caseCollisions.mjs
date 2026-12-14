#!/usr/bin/env node
/**
 * Tracked paths, or modules, that differ only in case: one file on a Mac's case-insensitive disk,
 * so checkout keeps one, or `./FleetNav` resolves to `fleetNav.ts` and only the Mac build fails.
 * Runs in the fleet checks (CI) and `vp run check:changed`; exits 1 naming each group.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;

const groupsBy = (names, keyOf) => {
  const groups = new Map();
  for (const name of names) {
    const key = keyOf(name);
    groups.set(key, [...(groups.get(key) ?? []), name]);
  }
  return [...groups.values()];
};

/** Groups of tracked source files that one import resolves differently on Mac and Linux. */
export function caseCollisions(files) {
  return groupsBy(
    files.filter((name) => SOURCE.test(name)),
    (file) => file.replace(SOURCE, "").toLowerCase(),
  ).filter((group) => new Set(group.map((file) => file.replace(SOURCE, ""))).size > 1);
}

/**
 * Groups of tracked paths, files or the folders that hold them, equal but for case: one
 * path on a case-insensitive disk. A folder clash is named once, not once per file under it.
 */
export function pathCollisions(files) {
  const paths = new Set();
  for (const file of files) {
    const parts = file.split("/");
    for (let end = 1; end <= parts.length; end += 1) paths.add(parts.slice(0, end).join("/"));
  }
  const clashes = groupsBy([...paths].sort(), (path) => path.toLowerCase()).filter(
    (group) => group.length > 1,
  );
  // A clash under a clashing folder is the folder's clash.
  const folders = clashes.map((group) => group[0].toLowerCase());
  return clashes.filter(
    (group) => !folders.some((folder) => group[0].toLowerCase().startsWith(`${folder}/`)),
  );
}

export function trackedSources(repo, paths = ["apps", "packages"]) {
  return NodeChildProcess.execFileSync("git", ["ls-files", "-z", "--", ...paths], {
    cwd: repo,
    encoding: "utf8",
    // The whole repo (vendored .repos included) is tens of thousands of paths.
    maxBuffer: 256 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);
}

/** What fails the check, in words, or null. */
export function collisionMessage(files) {
  const paths = pathCollisions(files);
  // Vendored reference repos (.repos/) aren't built here; their paths still clash on checkout.
  const modules = caseCollisions(files.filter((file) => !file.startsWith(".repos/")));
  const lines = [
    ...paths.map((group) => `  same path but for case: ${group.join(" / ")}`),
    ...modules.map((group) => `  same module but for case: ${group.join(" / ")}`),
  ];
  return lines.length
    ? `Files differ only in case; a Mac or Windows checkout keeps one of each and the build breaks there. Rename one of each:\n${lines.join("\n")}`
    : null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repo = process.argv[2] ?? NodePath.resolve(NodePath.dirname(process.argv[1]), "..");
  const message = collisionMessage(trackedSources(repo, []));
  if (message) {
    console.error(message);
    process.exit(1);
  }
  console.log("No tracked paths differ only in case.");
}
