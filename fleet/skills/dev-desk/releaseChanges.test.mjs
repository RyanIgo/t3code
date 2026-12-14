import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  CLIENT_PATHS,
  changedSince,
  SERVER_PATHS,
  releaseServerGap,
  serverBuildGap,
  serverChanges,
  uiChanges,
} from "./releaseChanges.mjs";

const script = NodePath.join(import.meta.dirname, "releaseChanges.mjs");
const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

/** A repo with one commit per entry of `commits` (each a map of file → content); returns shas. */
function repo(commits) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "release-changes-"));
  roots.push(root);
  const git = (...args) =>
    NodeChildProcess.execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  const shas = commits.map((files, index) => {
    for (const [file, content] of Object.entries(files)) {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, file), content);
    }
    git("add", ".");
    git("commit", "-q", "-m", `c${index}`);
    return git("rev-parse", "HEAD");
  });
  return { root, shas, git };
}

describe("hub deploy: which changes need the UI rebuilt", () => {
  it("counts a release-flags.json change as a UI change", () => {
    expect(uiChanges(["release-flags.json"])).toEqual(["release-flags.json"]);
  });

  it("keeps hub-only changes and the hub-read artifact helper out of the UI build", () => {
    expect(
      uiChanges([
        "fleet/hub/server.mjs",
        "fleet/hub/items.html",
        "packages/shared/src/artifacts.ts",
        "docs/release-flags.json",
      ]),
    ).toEqual([]);
    expect(uiChanges(["apps/web/src/main.tsx", "pnpm-lock.yaml"])).toEqual([
      "apps/web/src/main.tsx",
      "pnpm-lock.yaml",
    ]);
  });

  it("filters the file list deploy-hub.sh pipes in", () => {
    const out = NodeChildProcess.execFileSync("node", [script, "ui"], {
      input: "fleet/hub/server.mjs\nrelease-flags.json\n",
      encoding: "utf8",
    });
    expect(out).toBe("release-flags.json\n");
  });
});

describe("machines: whether the installed app is behind", () => {
  it("shows a machine behind after a flag-only release", () => {
    const { root, shas, git } = repo([
      { "release-flags.json": '{"flags":{}}', "apps/web/a.ts": "a" },
      { "release-flags.json": '{"flags":{"x":{"stage":"everyone"}}}' },
    ]);
    // The updater's check: git diff --quiet <installed> HEAD -- CLIENT_PATHS exits 1 when behind.
    expect(() => git("diff", "--quiet", shas[0], "HEAD", "--", ...CLIENT_PATHS)).toThrow();
    expect(changedSince(root, shas[0], CLIENT_PATHS)).toEqual(["release-flags.json"]);
  });
});

describe("releases: whether the machines' server program needs a rebuild", () => {
  it("picks server and shared package changes, not web or hub ones", () => {
    expect(
      serverChanges([
        "apps/server/src/ws.ts",
        "packages/contracts/src/a.ts",
        "apps/web/src/a.tsx",
        "fleet/hub/server.mjs",
        "apps/serverless/x.ts",
      ]),
    ).toEqual(["apps/server/src/ws.ts", "packages/contracts/src/a.ts"]);
  });

  it("says why the build is behind, and nothing when it isn't", () => {
    expect(serverBuildGap({ built: "3d7f53f2da", release: "abc", changed: [] })).toBeNull();
    const gap = serverBuildGap({
      built: "3d7f53f2da",
      release: "abc",
      changed: ["apps/server/a.ts", "apps/server/b.ts", "packages/c.ts", "packages/d.ts"],
    });
    expect(gap).toContain("from 3d7f53f2da");
    expect(gap).toContain("4 files: apps/server/a.ts, apps/server/b.ts, packages/c.ts, …");
    expect(gap).toContain("fleet/build-server.sh");
    expect(serverBuildGap({ built: null, release: "abc", changed: null })).toContain(
      "no fleet server build",
    );
    expect(serverBuildGap({ built: "zzz", release: "abc", changed: null })).toContain(
      "isn't a commit in this checkout",
    );
  });

  it("lists the server files changed since the build's commit", () => {
    const { root, shas } = repo([
      { "apps/server/a.ts": "1", "apps/web/b.ts": "1" },
      { "apps/web/b.ts": "2" },
      { "apps/server/a.ts": "2" },
    ]);
    expect(changedSince(root, shas[0], SERVER_PATHS)).toEqual(["apps/server/a.ts"]);
    expect(changedSince(root, shas[2], SERVER_PATHS)).toEqual([]);
    expect(changedSince(root, "0123456789abcdef0123456789abcdef01234567", SERVER_PATHS)).toBe(null);
  });

  it("checks the batch's release commit, not the checkout's HEAD", () => {
    // The auditor's case: the hub's build is A, the batch is cut at B with new server code,
    // and deploy done runs from a checkout still at A.
    const { root, shas, git } = repo([
      { "fleet/build-server.sh": "#!", "apps/server/a.ts": "1" },
      { "apps/server/a.ts": "2" },
    ]);
    git("checkout", "-q", shas[0]);
    const gap = releaseServerGap(root, { built: shas[0], release: shas[1] });
    expect(gap).toContain(`from ${shas[0]}`);
    expect(gap).toContain("apps/server/a.ts");
    expect(gap).toContain(`so ${shas[1].slice(0, 10)} isn't live`);
    // Rebuilt at B: nothing missing, from the same old checkout.
    expect(releaseServerGap(root, { built: shas[1], release: shas[1] })).toBeNull();
  });

  it("refuses when the release commit can't be found, and skips repos with no server build", () => {
    const { root } = repo([{ "fleet/build-server.sh": "#!" }]);
    expect(
      releaseServerGap(root, { built: "a", release: "0123456789abcdef0123456789abcdef01234567" }),
    ).toContain("isn't in this checkout and couldn't be fetched");
    expect(releaseServerGap("", { built: "a", release: "b" })).toContain("from a checkout");
    const other = repo([{ "README.md": "x" }]);
    expect(releaseServerGap(other.root, { built: null, release: other.shas[0] })).toBeNull();
  });
});
