import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  batchFlags,
  batchStagePlan,
  batchStages,
  checkReleaseFix,
  cutReleaseBranch,
  parseStages,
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

// Batch #17 carried #88 approved as switched off at first, but the cut put its flag at everyone.
describe("staged release cut (flag 8777bf564368)", () => {
  const items = [
    { id: "wi_88", number: 88, flagged: true, flag: { approved: "dev", approvedAt: "t" } },
    { id: "wi_89", number: 89, flagged: true, flag: { approved: "dev" } },
    { id: "wi_90", number: 90, flagged: true, flag: { approved: "me", approvedAt: "t" } },
    { id: "wi_91", number: 91, flagged: false },
  ];

  it("each item ships at the stage Rigo approved on its card, else everyone; --stage wins", () => {
    expect(batchStages(items, [88, 89, 90, 91])).toEqual({
      wi_88: "dev",
      wi_89: "everyone",
      wi_90: "me",
    });
    expect(batchStages(items, [88, 89], { 89: "me", 88: "everyone" })).toEqual({
      wi_88: "everyone",
      wi_89: "me",
    });
  });

  it("--stage takes <item #>=dev|me|everyone, comma separated", () => {
    expect(parseStages("88=dev, #90=me")).toEqual({ 88: "dev", 90: "me" });
    expect(() => parseStages("88=off")).toThrow(/--stage takes/);
  });

  it("the cut leaves a staged flag at its stage; without stages it goes to everyone (the bug)", () => {
    const before = file({ wi_88: { stage: "dev" }, wi_89: { stage: "dev" } });
    const old = JSON.parse(releaseFlagsText(before, ["wi_88", "wi_89"]).text).flags;
    expect(old.wi_88.stage).toBe("everyone");
    const staged = releaseFlagsText(before, ["wi_88", "wi_89"], {
      wi_88: "dev",
      wi_89: "everyone",
    });
    const flags = JSON.parse(staged.text).flags;
    expect(flags).toMatchObject({ wi_88: { stage: "dev" }, wi_89: { stage: "everyone" } });
    expect(staged.on).toEqual(["wi_89"]);
  });

  it("cuts the release branch with each flag at its stage", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "release-cut-"));
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "fleet/dev");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    NodeFS.writeFileSync(
      NodePath.join(dir, "release-flags.json"),
      file({ wi_88: { stage: "dev" }, wi_90: { stage: "dev" } }),
    );
    git("add", ".");
    git("commit", "-q", "-m", "base");
    cutReleaseBranch({
      cwd: dir,
      base: "HEAD",
      branch: "release/b17-x",
      names: ["wi_88", "wi_90"],
      stages: { wi_88: "dev", wi_90: "me" },
      message: "Release batch #17",
      tmpIndex: NodePath.join(dir, ".git", "cut.index"),
    });
    const flags = JSON.parse(git("show", "release/b17-x:release-flags.json")).flags;
    expect(flags).toMatchObject({ wi_88: { stage: "dev" }, wi_90: { stage: "me" } });
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });
});

// The auditor's replay of 3c3637972a: items 1 and 2 share one flag; item 1 is approved dev and
// item 2 names no stage. Cutting [1, 2] put the flag at everyone, [2, 1] kept it at dev.
describe("staged cut: items sharing a flag (flag 8777bf564368)", () => {
  const shared = (one, two) => [
    { id: "wi_1", number: 1, flagged: true, flag: { name: "shared", ...one } },
    { id: "wi_2", number: 2, flagged: true, flag: { name: "shared", ...two } },
  ];
  const approved = (stage) => ({ approved: stage, approvedAt: "t" });

  it("an explicit dev approval beats the other item's implied everyone, in both batch orders", () => {
    const items = shared(approved("dev"), { approved: "dev" });
    for (const order of [
      [1, 2],
      [2, 1],
    ]) {
      const plan = batchStagePlan(items, order);
      expect(plan.stages).toEqual({ shared: "dev" });
      expect(plan.conflicts).toEqual([
        {
          name: "shared",
          stage: "dev",
          items: expect.arrayContaining([
            { number: 1, stage: "dev" },
            { number: 2, stage: "everyone (default)" },
          ]),
        },
      ]);
      const before = JSON.stringify({ flags: { shared: { stage: "dev" } } });
      const text = releaseFlagsText(before, batchFlags(items, order), plan.stages).text;
      expect(JSON.parse(text).flags.shared.stage).toBe("dev");
    }
  });

  it("two explicit stages: the most restrictive wins, whatever the order", () => {
    const items = shared(approved("everyone"), approved("me"));
    expect(batchStages(items, [1, 2])).toEqual({ shared: "me" });
    expect(batchStages(items, [2, 1])).toEqual({ shared: "me" });
    expect(batchStages(items, [1, 2], { 1: "dev" })).toEqual({ shared: "dev" });
  });

  it("agreeing items, or none explicit: no conflict; none explicit ships to everyone", () => {
    expect(batchStagePlan(shared(approved("me"), approved("me")), [1, 2])).toEqual({
      stages: { shared: "me" },
      conflicts: [],
    });
    expect(batchStagePlan(shared({}, {}), [2, 1])).toEqual({
      stages: { shared: "everyone" },
      conflicts: [],
    });
  });
});

// The auditor's replay of b68f1b0a6a: item 1 approved dev and item 2 (no stage) share a flag at
// dev, and the batch is [2] only: the flag went to everyone and turned item 1 on, left out.
describe("staged cut: unshipped items left out of the batch (flag 8777bf564368)", () => {
  const items = (one = {}) => [
    {
      id: "wi_1",
      number: 1,
      flagged: true,
      flag: { name: "shared", approved: "dev", approvedAt: "t" },
      ...one,
    },
    { id: "wi_2", number: 2, flagged: true, flag: { name: "shared" } },
  ];

  it("a left-out item approved dev keeps the flag at dev, reported as a conflict", () => {
    const plan = batchStagePlan(items(), [2], {}, { shared: "dev" });
    expect(plan.stages).toEqual({ shared: "dev" });
    expect(plan.conflicts).toEqual([
      {
        name: "shared",
        stage: "dev",
        items: [{ number: 2, stage: "everyone (default)" }],
        leftOut: [{ number: 1, stage: "dev", why: "approved, not shipped" }],
      },
    ]);
  });

  it("a left-out item with no approval stays where the flag is now", () => {
    const unapproved = items({ flag: { name: "shared" } });
    expect(batchStages(unapproved, [2], {}, { shared: "me" })).toEqual({ shared: "me" });
    expect(batchStages(unapproved, [2], {}, {})).toEqual({ shared: "dev" });
  });

  it("a left-out item shipped at everyone (or reverted) holds nothing back", () => {
    for (const done of [
      { deployedAt: "t" },
      { live: { build: "abc", at: "t" } },
      { reverted: { at: "t" } },
    ]) {
      const plan = batchStagePlan(items(done), [2], {}, { shared: "everyone" });
      expect(plan).toEqual({ stages: { shared: "everyone" }, conflicts: [] });
    }
  });
});

// The auditor's replay of 507a9aadcb: item 1 shipped dark at dev in batch #17 (flag still dev),
// then a batch of item 2 alone (no stage) put the shared flag at everyone with no warning.
describe("staged cut: items sharing a flag that already shipped (flag 8777bf564368)", () => {
  const shippedDark = (one = {}) => [
    {
      id: "wi_1",
      number: 1,
      flagged: true,
      flag: { name: "shared", approved: "dev", approvedAt: "2026-12-14T10:00:00Z" },
      deployedAt: "2026-12-14T12:00:00Z",
      ...one,
    },
    { id: "wi_2", number: 2, flagged: true, flag: { name: "shared" } },
  ];
  const batch17 = (stage) => [
    {
      id: "b17",
      number: 17,
      status: "used",
      items: [1],
      release: { flags: [], stages: { shared: stage } },
    },
  ];

  it("shipped dark at dev: a later batch of item 2 keeps the flag at dev, naming item 1", () => {
    const plan = batchStagePlan(shippedDark(), [2], {}, { shared: "dev" }, batch17("dev"));
    expect(plan.stages).toEqual({ shared: "dev" });
    expect(plan.conflicts[0].leftOut).toEqual([
      { number: 1, stage: "dev", why: "shipped at it in batch #17" },
    ]);
  });

  it("the recorded ship stage counts over the file and an approval from before it shipped", () => {
    const items = shippedDark({
      flag: { name: "shared", approved: "everyone", approvedAt: "2026-12-14T09:00:00Z" },
    });
    expect(batchStages(items, [2], {}, { shared: "everyone" }, batch17("me"))).toEqual({
      shared: "me",
    });
  });

  it("Rigo approving a wider stage after it shipped lets the flag widen", () => {
    const items = shippedDark({
      flag: { name: "shared", approved: "everyone", approvedAt: "2026-12-15T09:00:00Z" },
    });
    expect(batchStagePlan(items, [2], {}, { shared: "dev" }, batch17("dev"))).toEqual({
      stages: { shared: "everyone" },
      conflicts: [],
    });
  });

  it("shipped at everyone: nothing held back", () => {
    expect(
      batchStagePlan(shippedDark(), [2], {}, { shared: "everyone" }, batch17("everyone")),
    ).toEqual({ stages: { shared: "everyone" }, conflicts: [] });
  });

  it("shipped with no recorded stage: the flag's stage in the file now, else everyone", () => {
    expect(batchStages(shippedDark(), [2], {}, { shared: "dev" }, [])).toEqual({ shared: "dev" });
    expect(batchStages(shippedDark(), [2], {}, {}, [])).toEqual({ shared: "everyone" });
  });

  it("reverted after shipping dark: nothing held back", () => {
    const items = shippedDark({ reverted: { at: "2026-12-14T13:00:00Z" } });
    expect(batchStages(items, [2], {}, { shared: "dev" }, batch17("dev"))).toEqual({
      shared: "everyone",
    });
  });

  it("the batch's own explicit stages still apply under the cap", () => {
    const items = shippedDark();
    expect(batchStages(items, [2], { 2: "dev" }, { shared: "me" }, batch17("me"))).toEqual({
      shared: "dev",
    });
    expect(batchStages(items, [2], { 2: "everyone" }, { shared: "me" }, batch17("me"))).toEqual({
      shared: "me",
    });
  });
});
