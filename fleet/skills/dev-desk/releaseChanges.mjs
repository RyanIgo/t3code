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

// fleet/hub/leanRules.mjs is shared: the hub runs it and the UI bundles it.
export const SHARED_HUB_UI = "fleet/hub/leanRules.mjs";
const UI =
  /^(apps\/|packages\/|package\.json$|pnpm-|bun\.lock|vite|tsconfig|release-flags\.json$|fleet\/hub\/leanRules\.mjs$)/;
// Read by the hub at deploy time (artifact pages), not bundled into the UI.
const NOT_UI = /^packages\/shared\/src\/artifacts\.ts$/;

/** The changed files the hosted UI build bundles: any of them means a full UI build. */
export const uiChanges = (files) => files.filter((file) => UI.test(file) && !NOT_UI.test(file));

/** What a machine's installed T3 app is built from: a change here shows the machine behind. */
export const CLIENT_PATHS = ["apps/web", "packages", RELEASE_FLAGS, SHARED_HUB_UI];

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

/** The commit of the hub's current fleet server build; throws when it can't be read. */
export async function hubServerCommit(hub, channel = "main") {
  const response = await fetch(`${hub}/fleet/server/${channel}/meta.json`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`meta.json: the hub answered ${response.status}`);
  const meta = JSON.parse(await response.text());
  if (typeof meta?.commit !== "string" || !meta.commit) throw new Error("meta.json has no commit");
  return meta.commit;
}

/**
 * For `items deploy done`: why it must not record the deploy yet, or null. Fails closed (any
 * lookup or git failure refuses; only --server-skip gets past) and checks the bound batch's
 * release commit, never this checkout's HEAD. A release without fleet/build-server.sh passes.
 */
export async function deployDoneServerGap({ state, root, readBuilt }) {
  try {
    const body = state?.body;
    if (!state || state.error || !(state.status >= 200 && state.status < 300))
      return `Couldn't read this chat's deploys from the hub (${state?.error ?? `it answered ${state?.status}`}).`;
    if (!body || typeof body !== "object" || !Array.isArray(body.deploys))
      return "The hub's answer has no deploys to check.";
    const running = body.deploys.find((deploy) => deploy?.status === "running");
    if (!running) return "There is no running deploy on the hub (items deploy start first).";
    const batch = (Array.isArray(body.batches) ? body.batches : []).find(
      (entry) => entry?.id === running.batch,
    );
    if (!batch) return `The running deploy's batch (${running.batch ?? "none"}) isn't on the hub.`;
    const release = batch.release?.commit;
    if (typeof release !== "string" || !/^[0-9a-f]{7,64}$/.test(release))
      return `Batch #${batch.number} has no recorded release commit to check the server build against (items release cut ${batch.number}).`;
    if (!root)
      return "Run deploy done from a checkout of the repo: it checks the release's server build.";
    if (!hasCommit(root, release)) {
      try {
        git(root, ["fetch", "--quiet", "origin", release]);
      } catch {}
      if (!hasCommit(root, release))
        return `The release commit ${release} isn't in this checkout and couldn't be fetched; fetch it (git fetch origin <release branch>) and run deploy done again.`;
    }
    const fleet = git(root, ["ls-tree", "--name-only", release, "--", "fleet/build-server.sh"]);
    if (!fleet.trim()) return null;
    let built;
    try {
      built = await readBuilt();
    } catch (error) {
      return `Couldn't read the hub's server build (${error.message}).`;
    }
    if (!hasCommit(root, built)) {
      try {
        git(root, ["fetch", "--quiet", "origin", built]);
      } catch {}
    }
    return serverBuildGap({
      built,
      release: release.slice(0, 10),
      changed: changedSince(root, built, SERVER_PATHS, release),
    });
  } catch (error) {
    return `The server build check failed (${error.message}).`;
  }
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
