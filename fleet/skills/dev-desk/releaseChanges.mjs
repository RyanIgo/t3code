#!/usr/bin/env node
// Which release steps changed files need (UI build, app install, server build); used by the hub
// deploy script, the machines' updater and `items deploy done`. release-flags.json is built into
// the app, so a flag-only release needs both the UI build and the install.
// CLI: `<files> | releaseChanges.mjs ui` filters to UI files; `releaseChanges.mjs server [<commit>]`.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const RELEASE_FLAGS = "release-flags.json";

const UI = /^(apps\/|packages\/|package\.json$|pnpm-|bun\.lock|vite|tsconfig|release-flags\.json$)/;
// Read by the hub at deploy time (artifact pages), not bundled into the UI.
const NOT_UI = /^packages\/shared\/src\/artifacts\.ts$/;

/** The changed files the hosted UI build bundles: any of them means a full UI build. */
export const uiChanges = (files) => files.filter((file) => UI.test(file) && !NOT_UI.test(file));

/** What a machine's installed T3 app is built from: a change here shows the machine behind. */
export const CLIENT_PATHS = ["apps/web", "packages", RELEASE_FLAGS];

/** What the machines' T3 server program (fleet/build-server.sh) is built from. */
export const SERVER_PATHS = ["apps/server", "packages"];
const SERVER = /^(apps\/server|packages)\//;
export const serverChanges = (files) => files.filter((file) => SERVER.test(file));

/**
 * Why the machines' server build is behind the release, or null when it isn't. `built` is the
 * commit the hub's build records (meta.json), `changed` the server files changed since it, or null
 * when that commit isn't in this checkout.
 */
export function serverBuildGap({ built, release, changed }) {
  const rebuild = `Run fleet/build-server.sh --batch <id> from the release checkout, then Install the machines.`;
  if (!built) return `The hub has no fleet server build. ${rebuild}`;
  if (changed === null)
    return `The hub's server build (${built}) isn't a commit in this checkout; fetch, or rebuild. ${rebuild}`;
  if (changed.length === 0) return null;
  const shown = changed.slice(0, 3).join(", ") + (changed.length > 3 ? ", …" : "");
  return `The machines' server program is from ${built}, and server code changed since (${changed.length} files: ${shown}), so ${release} isn't live on them. ${rebuild}`;
}

const git = (root, args) =>
  NodeChildProcess.execFileSync("git", ["-c", "core.quotePath=false", ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });

/** The files `paths` cover that changed from `since` to `to`, or null when `since` is unknown. */
export function changedSince(root, since, paths, to = "HEAD") {
  try {
    git(root, ["cat-file", "-e", `${since}^{commit}`]);
  } catch {
    return null;
  }
  return git(root, ["diff", "--name-only", since, to, "--", ...paths])
    .split("\n")
    .filter(Boolean);
}

const hasCommit = (root, commit) => {
  try {
    git(root, ["cat-file", "-e", `${commit}^{commit}`]);
    return true;
  } catch {
    return false;
  }
};

/** The commit of the hub's current fleet server build, or null when it has none. */
export async function hubServerCommit(hub, channel = "main") {
  const response = await fetch(`${hub}/fleet/server/${channel}/meta.json`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`the hub answered ${response.status}`);
  const meta = await response.json();
  return typeof meta?.commit === "string" && meta.commit ? meta.commit : null;
}

/**
 * For `items deploy done`: why the machines' server build (`built`, the hub's meta.json commit)
 * lacks server changes of `release`, the bound batch's recorded release commit. Checked against
 * that commit wherever it runs (not this checkout's HEAD); fetched from origin when missing here.
 * null when the release has no fleet/build-server.sh (another repo) or the build is current.
 */
export function releaseServerGap(root, { built, release }) {
  if (!root)
    return "Run deploy done from a checkout of the repo: it checks the release's server build.";
  if (!hasCommit(root, release)) {
    try {
      git(root, ["fetch", "--quiet", "origin", release]);
    } catch {}
    if (!hasCommit(root, release))
      return `The release commit ${release} isn't in this checkout and couldn't be fetched; fetch it (git fetch origin <release branch>) and run deploy done again.`;
  }
  try {
    git(root, ["cat-file", "-e", `${release}:fleet/build-server.sh`]);
  } catch {
    return null;
  }
  const short = release.slice(0, 10);
  return serverBuildGap({
    built,
    release: short,
    changed: built ? changedSince(root, built, SERVER_PATHS, release) : null,
  });
}

function hubUrl() {
  const configured =
    process.env.T3_FLEET_HUB_URL?.trim() ||
    (() => {
      try {
        const file = NodePath.join(NodeOS.homedir(), ".config", "t3-fleet", "hub-url");
        return NodeFS.readFileSync(file, "utf8").trim();
      } catch {
        return "";
      }
    })();
  if (!configured) throw new Error("No fleet hub address (~/.config/t3-fleet/hub-url).");
  return new URL(configured).origin;
}

async function main([what, since]) {
  if (what === "ui") {
    const listed = NodeFS.readFileSync(0, "utf8").split("\n").filter(Boolean);
    for (const file of uiChanges(listed)) console.log(file);
    return;
  }
  if (what === "server") {
    const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
    const built = since ?? (await hubServerCommit(hubUrl()));
    const changed = built ? changedSince(root, built, SERVER_PATHS) : null;
    const gap = serverBuildGap({
      built,
      release: git(root, ["rev-parse", "--short", "HEAD"]).trim(),
      changed,
    });
    console.log(gap ?? `The server build (${built}) has every server change: no rebuild needed.`);
    process.exitCode = gap ? 1 : 0;
    return;
  }
  throw new Error(
    "Usage: <files> | releaseChanges.mjs ui, or releaseChanges.mjs server [<commit>]",
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 2;
  });
}
