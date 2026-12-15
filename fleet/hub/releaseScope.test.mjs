import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { gitIsAncestor, releaseMergeChecks } from "../skills/dev-desk/releaseCut.mjs";
import { bindBatch, releaseVerdict } from "./releaseBatches.mjs";
import { changeItems } from "./workItems.mjs";

// Deploy start blocks only on unflagged unpassed items the release commit
// holds, and on any it can't tell about (fails closed).
const at = "2026-12-14T10:00:00Z";
const CUT = "aaaaaaaaaaaa1111";
const BEFORE = "bbbbbbbbbbbb2222"; // merged before the cut: in the release
const AFTER = "cccccccccccc3333"; // merged after the cut: not in it
const unflagged = (number, merges) => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  status: "test",
  unflaggable: { reason: "script" },
  progress: { stage: "merged" },
  ...(merges ? { merges: merges.map((sha) => ({ sha, actor: "helper", at })) } : {}),
});
const stateWith = (...items) => ({
  version: 1,
  humanVersion: 1,
  items: [{ ...unflagged(1), status: "done", unflaggable: undefined, flagged: true }, ...items],
  batches: [
    {
      id: "b27",
      number: 27,
      status: "approved",
      items: [1],
      log: [],
      release: { branch: "release/b27", commit: CUT },
    },
  ],
  deploys: [],
});
// What git would answer in a checkout: BEFORE is in the cut, AFTER isn't, anything else unknown.
const git = (sha, commit) =>
  commit !== CUT ? null : sha === BEFORE ? true : sha === AFTER ? false : null;

describe("release start counts only unflagged items in the release", () => {
  it("an unflagged unpassed item merged after the cut no longer blocks the start", () => {
    const state = stateWith(unflagged(121, [AFTER]));
    const mergeChecks = releaseMergeChecks(state, git);
    expect(mergeChecks).toEqual([
      { commit: CUT, items: [{ item: 121, shas: [AFTER], verdict: "outside" }] },
    ]);
    expect(bindBatch(state, { id: "d1", number: 1 }, "b27", { at, who: "s", mergeChecks })).toEqual(
      { batch: expect.objectContaining({ id: "b27", deploy: "d1" }) },
    );
  });

  it("one inside the release still blocks, naming it", () => {
    const state = stateWith(unflagged(121, [AFTER]), unflagged(131, [BEFORE]));
    const mergeChecks = releaseMergeChecks(state, git);
    const result = bindBatch(state, { id: "d1" }, "b27", { at, who: "s", mergeChecks });
    expect(result.error).toMatch(/#131 Item 131 \(its merge is in release commit aaaaaaaaaa\)/);
    expect(result.error).not.toMatch(/#121/);
  });

  it("unknown blocks: no merge recorded, git can't tell, an unchecked merge, no checks sent", () => {
    const noSha = stateWith(unflagged(135));
    expect(
      bindBatch(noSha, { id: "d1" }, "b27", {
        at,
        who: "s",
        mergeChecks: releaseMergeChecks(noSha, git),
      }).error,
    ).toMatch(/#135 Item 135 \(no merge commit is recorded on it/);

    const lost = stateWith(unflagged(135, ["dddddddddddd4444"]));
    expect(
      bindBatch(lost, { id: "d1" }, "b27", {
        at,
        who: "s",
        mergeChecks: releaseMergeChecks(lost, git),
      }).error,
    ).toMatch(/#135 .*couldn't tell whether release commit aaaaaaaaaa holds its merge/);

    // Checked when it had one merge; a second merge (inside) was recorded since.
    const later = stateWith(unflagged(121, [AFTER]));
    const stale = releaseMergeChecks(later, git);
    later.items[1].merges.push({ sha: BEFORE, actor: "helper", at });
    expect(
      bindBatch(later, { id: "d1" }, "b27", { at, who: "s", mergeChecks: stale }).error,
    ).toMatch(/#121 .*a merge recorded on it wasn't checked/);

    // A check for another commit, or none at all.
    const other = stateWith(unflagged(121, [AFTER]));
    const elsewhere = [
      { commit: "eeeeeeeeeeee", items: [{ item: 121, shas: [AFTER], verdict: "outside" }] },
    ];
    expect(
      bindBatch(other, { id: "d1" }, "b27", { at, who: "s", mergeChecks: elsewhere }).error,
    ).toMatch(/#121 .*wasn't checked against release commit/);
    expect(bindBatch(other, { id: "d1" }, "b27", { at, who: "s", mergeChecks: [] }).error).toMatch(
      /#121/,
    );
  });

  it("no release commit yet: can't tell, blocks", () => {
    const state = stateWith(unflagged(121, [AFTER]));
    delete state.batches[0].release;
    expect(releaseVerdict(state.items[1], state.batches[0], []).why).toMatch(/no release commit/);
  });

  it("through deploy-start: one merged after the cut starts; without the check it blocks", () => {
    const run = (mergeChecks) =>
      changeItems(
        stateWith(unflagged(121, [AFTER])),
        { op: "deploy-start", batch: "b27", ...(mergeChecks ? { mergeChecks } : {}) },
        { at, by: "agent", id: "s1" },
      );
    const state = stateWith(unflagged(121, [AFTER]));
    expect(run(releaseMergeChecks(state, git)).state.deploys.at(-1)).toMatchObject({
      status: "running",
      batch: "b27",
    });
    expect(run().error).toMatch(
      /#121 Item 121 \(its merge wasn't checked.*can't sit behind a flag/,
    );
  });
});

describe("the desk's git check", () => {
  it("answers in, out, or can't tell (a commit git doesn't have)", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "release-scope-"));
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    try {
      git("init", "--quiet");
      git(
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "a",
      );
      const first = git("rev-parse", "HEAD");
      git(
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "b",
      );
      const second = git("rev-parse", "HEAD");
      const isAncestor = gitIsAncestor(dir);
      expect(isAncestor(first, second)).toBe(true);
      expect(isAncestor(second, first)).toBe(false);
      expect(isAncestor("0123456789abcdef0123456789abcdef01234567", second)).toBeNull();
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a shallow checkout can't say 'not in the release': deepened from origin, else unknown", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "release-shallow-"));
    const git = (cwd, ...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
    const commit = (cwd, message) => {
      git(
        cwd,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        message,
      );
      return git(cwd, "rev-parse", "HEAD");
    };
    try {
      const full = NodePath.join(root, "full");
      NodeFS.mkdirSync(full);
      git(full, "init", "--quiet");
      const merged = commit(full, "the item's merge");
      commit(full, "between");
      const release = commit(full, "the release commit");
      git(full, "tag", "item-merge", merged);
      // Depth one: both commits present, the ancestry between them missing.
      const clone = (name) => {
        const dir = NodePath.join(root, name);
        git(root, "clone", "--quiet", "--depth", "1", `file://${full}`, dir);
        git(dir, "fetch", "--quiet", "--depth", "1", "origin", "tag", "item-merge");
        expect(git(dir, "rev-parse", "--is-shallow-repository")).toBe("true");
        expect(() => git(dir, "merge-base", "--is-ancestor", merged, release)).toThrow();
        return dir;
      };
      // Origin reachable: deepened, then the true answer (in the release).
      expect(gitIsAncestor(clone("deepens"))(merged, release)).toBe(true);
      // Origin gone: can't tell, so the item blocks.
      const cut = clone("offline");
      git(cut, "remote", "remove", "origin");
      expect(gitIsAncestor(cut)(merged, release)).toBeNull();
      expect(
        releaseMergeChecks(
          {
            items: [{ number: 121, unflaggable: { reason: "script" }, merges: [{ sha: merged }] }],
            batches: [{ status: "approved", release: { commit: release } }],
          },
          gitIsAncestor(cut),
        )[0].items[0],
      ).toMatchObject({ item: 121, verdict: "unknown" });
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
