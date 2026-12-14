import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  batchFlags,
  checkReleaseFix,
  cutReleaseBranch,
  releaseFlagsText,
  shippedFlags,
  unbatchedUnflagged,
} from "./releaseCut.mjs";

const file = (flags) => JSON.stringify({ about: "x", flags }, null, 2);

describe("#69 release cut", () => {
  it("a batch turns on its items' flags, skipping items that ship as is", () => {
    const items = [
      { id: "wi_1", number: 1, flagged: true },
      { id: "wi_2", number: 2, flagged: true, flag: { name: "named" } },
      { id: "wi_3", number: 3, flagged: false },
      { id: "wi_4", number: 4, flagged: true, unflaggable: { reason: "schema" } },
      { id: "wi_5", number: 5, flagged: true },
    ];
    expect(batchFlags(items, [1, 2, 3, 4])).toEqual(["wi_1", "named"]);
  });

  it("refuses a cut while unflaggable merged work outside the batch would ride along (0fecf16fd5b6)", () => {
    const merged = { progress: { stage: "merged" } };
    const items = [
      { number: 1, ...merged, flagged: true },
      { number: 2, ...merged, unflaggable: { reason: "cleanup" } },
      { number: 3, status: "done", flagged: false },
      { number: 4, status: "agent", unflaggable: { reason: "not merged yet" } },
      { number: 5, ...merged, unflaggable: { reason: "x" }, reverted: { at: "t" } },
      { number: 6, status: "done", flagged: false, deployedAt: "t" },
      { number: 7, status: "test", flagged: false, live: { build: "abc" } },
      { number: 8, ...merged, unflaggable: { reason: "x" }, stashed: true },
      { number: 9, status: "test", unflaggable: { reason: "in the batch" } },
      { number: 10, ...merged, unflaggable: { reason: "carried by Deploy anyway" } },
    ];
    const batch = { items: [1, 9], bypass: { carried: [10] } };
    // A stashed merge is still on the dev branch (auditor, #96): it rides along, so it counts.
    expect(unbatchedUnflagged(items, batch).map((item) => item.number)).toEqual([2, 3, 8]);
    expect(unbatchedUnflagged(items, { items: [1, 2, 3, 8, 9, 10] })).toEqual([]);
  });

  it("only the named flags go to everyone; the rest keep their stage (dark on live)", () => {
    const before = file({
      wi_1: { stage: "dev", what: "a" },
      wi_2: { stage: "dev", what: "b" },
      wi_3: { stage: "me", what: "c" },
    });
    const { text, on, missing } = releaseFlagsText(before, ["wi_1", "gone"]);
    const flags = JSON.parse(text).flags;
    expect(flags.wi_1).toEqual({ stage: "everyone", what: "a" });
    expect(flags.wi_2.stage).toBe("dev");
    expect(flags.wi_3.stage).toBe("me");
    expect(on).toEqual(["wi_1"]);
    expect(missing).toEqual(["gone"]);
    expect(shippedFlags(text, ["wi_1", "gone"])).toEqual(["wi_1"]);
  });

  it("cuts the branch with one commit from the dev commit, without touching the checkout", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "release-cut-"));
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "fleet/dev");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    NodeFS.writeFileSync(
      NodePath.join(dir, "release-flags.json"),
      file({ wi_1: { stage: "dev" }, wi_2: { stage: "dev" } }),
    );
    NodeFS.writeFileSync(NodePath.join(dir, "app.txt"), "app\n");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    const cut = cutReleaseBranch({
      cwd: dir,
      base: "HEAD",
      branch: "release/b1-abc",
      names: ["wi_1"],
      message: "Release batch #1",
      tmpIndex: NodePath.join(dir, ".git", "cut.index"),
    });
    expect(cut.from).toBe(base);
    expect(cut.commit).not.toBe(base);
    expect(git("rev-parse", "release/b1-abc")).toBe(cut.commit);
    expect(git("rev-parse", "release/b1-abc^")).toBe(base);
    expect(git("diff", "--name-only", base, cut.commit)).toBe("release-flags.json");
    const flags = JSON.parse(git("show", "release/b1-abc:release-flags.json")).flags;
    expect(flags).toMatchObject({ wi_1: { stage: "everyone" }, wi_2: { stage: "dev" } });
    // The dev branch and its working tree are untouched.
    expect(git("rev-parse", "HEAD")).toBe(base);
    expect(git("status", "--porcelain")).toBe("");
    expect(() =>
      cutReleaseBranch({
        cwd: dir,
        base: "HEAD",
        branch: "release/b1-abc",
        names: [],
        message: "x",
        tmpIndex: NodePath.join(dir, ".git", "cut2.index"),
      }),
    ).toThrow(/already exists/);
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("#117: a release fix is a commit on origin's release branch on top of the recorded one", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "release-fix-"));
    const dir = NodePath.join(root, "work");
    const origin = NodePath.join(root, "origin.git");
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    const commit = (name) => {
      NodeFS.writeFileSync(NodePath.join(dir, name), `${name}\n`);
      git("add", ".");
      git("commit", "-q", "-m", name);
      return git("rev-parse", "HEAD");
    };
    NodeFS.mkdirSync(dir);
    NodeChildProcess.execFileSync("git", ["init", "-q", "--bare", origin]);
    git("init", "-q", "-b", "fleet/dev");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    git("remote", "add", "origin", origin);
    const branch = "release/b14-x";
    // What the desk does before the check (it refuses when this fetch fails).
    const fetch = () => {
      try {
        git("fetch", "-q", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`);
      } catch {}
    };
    const base = commit("base");
    git("checkout", "-q", "-b", branch);
    const recorded = commit("flags");
    const fix = commit("mac-fix");
    const check =
      (over = {}) =>
      () =>
        checkReleaseFix({ cwd: dir, branch, recorded, at: fix, ...over });

    // Missing on origin: the local branch has the fix, but nothing is pushed.
    fetch();
    expect(check()).toThrow(/push the release branch first/);
    // Unpushed: origin has the recorded commit, the fix is only local.
    git("push", "-q", "origin", `${recorded}:refs/heads/${branch}`);
    fetch();
    expect(check()).toThrow(/isn't on origin's release\/b14-x .*push the release branch first/);
    // Pushed: accepted, by short sha too.
    git("push", "-q", "origin", branch);
    fetch();
    expect(check({ at: fix.slice(0, 10) })()).toBe(fix);

    // The recorded commit itself, an older one, a commit off the branch, and junk are refused.
    expect(check({ at: recorded })).toThrow(/already records/);
    expect(check({ recorded: fix, at: recorded })).toThrow(/doesn't descend/);
    git("checkout", "-q", "fleet/dev");
    const elsewhere = commit("dev-work");
    expect(check({ at: elsewhere })).toThrow(/isn't on origin's release\/b14-x/);
    expect(check({ recorded: base, at: "nope" })).toThrow(/isn't a commit/);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });
});
