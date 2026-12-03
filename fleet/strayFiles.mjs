#!/usr/bin/env node
/**
 * Untracked files that shadow tracked ones (`.ts` resolves before `.tsx`) fail the build, and
 * pulls never remove them. As a script it exits 1 and names them; it deletes nothing, since
 * they may be someone's work in progress.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodePath from "node:path";

const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
const ROOTS = ["apps", "packages"];

const modulePath = (file) => file.replace(SOURCE, "");

/** The untracked files whose module path (path without extension) matches a tracked file's. */
export function shadowingFiles(tracked, untracked) {
  const modules = new Set(tracked.filter((file) => SOURCE.test(file)).map(modulePath));
  return untracked.filter((file) => SOURCE.test(file) && modules.has(modulePath(file))).toSorted();
}

/** One line, so the Machines page (failureText) shows the names, not just a header. */
export function strayMessage(files) {
  return `Install failed: untracked files shadow tracked ones and break the build: ${files.join(
    ", ",
  )}. Move or delete them in this checkout, then install again.`;
}

function listFiles(repo, args) {
  return NodeChildProcess.execFileSync("git", ["ls-files", "-z", ...args, "--", ...ROOTS], {
    cwd: repo,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repo = process.argv[2] ?? NodePath.resolve(NodePath.dirname(process.argv[1]), "..");
  // Ignored files (node_modules, dist, build output) are left out: only the stray sources.
  const found = shadowingFiles(
    listFiles(repo, []),
    listFiles(repo, ["--others", "--exclude-standard"]),
  );
  if (found.length > 0) {
    console.error(strayMessage(found));
    process.exit(1);
  }
}
