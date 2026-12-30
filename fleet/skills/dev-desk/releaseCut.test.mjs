import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  batchFlags,
  batchFlagsMissing,
  batchStagePlan,
  batchStages,
  checkReleaseFix,
  cutReleaseBranch,
  flagShippedOf,
  gitIsAncestor,
  gitStageReader,
  parseStages,
  releaseFlagsText,
  resolveCutBase,
  ridersAtCommit,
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
describe("staged release cut", () => {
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
describe("staged cut: items sharing a flag", () => {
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

// Another item on the shared flag, left out of the batch, caps the flag at its latest event: a
// used batch that shipped it (at its deploy-done time, with the stage its cut recorded) or Rigo's
// stage approval on its card. Reverted caps nothing. The batch here is item 2 alone, no stage.
describe("staged cut: other items on a shared flag cap it at their latest event", () => {
  const T = (n) => `2026-12-15T10:${String(n).padStart(2, "0")}:00.000Z`;
  /** Replays `events` on item 1: ["ship", stage] | ["approve", stage] | ["revert"]. */
  const replay = (events) => {
    const one = { id: "wi_1", number: 1, flagged: true, flag: { name: "shared" } };
    const batches = [];
    events.forEach(([kind, stage], index) => {
      const at = T(index + 1);
      if (kind === "ship") {
        // deploy-done keeps the first deploy time, as the hub does.
        one.deployedAt ??= at;
        batches.push({
          id: `b${index}`,
          number: 10 + index,
          status: "used",
          items: [1],
          usedAt: at,
          release: { flags: [], stages: { shared: stage } },
        });
      }
      if (kind === "approve") one.flag = { name: "shared", approved: stage, approvedAt: at };
      if (kind === "revert") one.reverted = { at };
    });
    const items = [one, { id: "wi_2", number: 2, flagged: true, flag: { name: "shared" } }];
    return batchStagePlan(items, [2], {}, { shared: "dev" }, batches);
  };
  const S = ["dev", "me", "everyone"];
  const cases = [
    // The auditor's cases.
    { name: "approved dev, left out", events: [["approve", "dev"]], cap: "dev" },
    {
      name: "shipped dark at dev",
      events: [
        ["approve", "dev"],
        ["ship", "dev"],
      ],
      cap: "dev",
    },
    {
      name: "shipped dark, then approved everyone",
      events: [
        ["approve", "dev"],
        ["ship", "dev"],
        ["approve", "everyone"],
      ],
      cap: "everyone",
    },
    {
      name: "shipped dark, approved everyone, shipped dark again (staged override)",
      events: [
        ["approve", "dev"],
        ["ship", "dev"],
        ["approve", "everyone"],
        ["ship", "dev"],
      ],
      cap: "dev",
    },
    // Repeats and reverts.
    { name: "shipped at everyone", events: [["ship", "everyone"]], cap: "everyone" },
    {
      name: "shipped me then everyone",
      events: [
        ["ship", "me"],
        ["ship", "everyone"],
      ],
      cap: "everyone",
    },
    {
      name: "shipped everyone then me",
      events: [
        ["ship", "everyone"],
        ["ship", "me"],
      ],
      cap: "me",
    },
    {
      name: "approved twice after shipping",
      events: [
        ["ship", "everyone"],
        ["approve", "everyone"],
        ["approve", "me"],
      ],
      cap: "me",
    },
    {
      name: "approved me, then shipped everyone",
      events: [
        ["approve", "me"],
        ["ship", "everyone"],
      ],
      cap: "everyone",
    },
    {
      name: "reverted after shipping dark",
      events: [["ship", "dev"], ["revert"]],
      cap: "everyone",
    },
    {
      name: "reverted, then approved dev",
      events: [["revert"], ["approve", "dev"]],
      cap: "everyone",
    },
    { name: "no event, flag at dev", events: [], cap: "dev" },
  ];
  // Every two-event sequence too: the cap is always the latest event's stage.
  for (const a of S)
    for (const b of S)
      for (const [x, y] of [
        ["ship", "ship"],
        ["ship", "approve"],
        ["approve", "ship"],
        ["approve", "approve"],
      ])
        cases.push({
          name: `${x} ${a}, then ${y} ${b}`,
          events: [
            [x, a],
            [y, b],
          ],
          cap: b,
        });

  it.each(cases)("$name: the flag ships at $cap", ({ events, cap }) => {
    const plan = replay(events);
    expect(plan.stages).toEqual({ shared: cap });
    const left = plan.conflicts[0]?.leftOut ?? [];
    expect(left.map((entry) => [entry.number, entry.stage])).toEqual(
      cap === "everyone" ? [] : [[1, cap]],
    );
  });

  it("the conflict says why: the batch that shipped it, or its card", () => {
    expect(replay([["ship", "dev"]]).conflicts[0].leftOut[0].why).toBe(
      "shipped at it in batch #10",
    );
    expect(replay([["approve", "me"]]).conflicts[0].leftOut[0].why).toBe("approved on its card");
  });

  it("an unshipped item with no approval stays where the flag is now", () => {
    const items = [
      { id: "wi_1", number: 1, flagged: true, flag: { name: "shared" } },
      { id: "wi_2", number: 2, flagged: true, flag: { name: "shared" } },
    ];
    expect(batchStages(items, [2], {}, { shared: "me" })).toEqual({ shared: "me" });
    expect(batchStages(items, [2], {}, {})).toEqual({ shared: "dev" });
  });

  it("shipped outside any recorded batch: the flag's stage now, else everyone", () => {
    const items = [
      {
        id: "wi_1",
        number: 1,
        flagged: true,
        flag: { name: "shared" },
        live: { build: "a", at: "t" },
      },
      { id: "wi_2", number: 2, flagged: true, flag: { name: "shared" } },
    ];
    expect(batchStages(items, [2], {}, { shared: "dev" }, [])).toEqual({ shared: "dev" });
    expect(batchStages(items, [2], {}, {}, [])).toEqual({ shared: "everyone" });
  });

  it("the batch's own explicit stages still apply under the cap", () => {
    const items = [
      {
        id: "wi_1",
        number: 1,
        flagged: true,
        flag: { name: "shared", approved: "me", approvedAt: "t" },
      },
      { id: "wi_2", number: 2, flagged: true, flag: { name: "shared" } },
    ];
    expect(batchStages(items, [2], { 2: "dev" })).toEqual({ shared: "dev" });
    expect(batchStages(items, [2], { 2: "everyone" })).toEqual({ shared: "me" });
  });
});

// Batch #17 was cut before stage records: the cut set #88's flag to everyone, then its release
// commit b95784d0ea put it back to dev. Its used batch has no release.stages, so the planner
// assumed everyone and a later batch of a sibling on the flag widened it.
describe("staged cut: a shipped batch's stage comes from its release commit", () => {
  const item88 = {
    id: "wi_88",
    number: 88,
    flagged: true,
    flag: { name: "keys", approved: "everyone", approvedAt: "2026-12-14T09:00:00Z" },
    deployedAt: "2026-12-14T12:00:00Z",
  };
  const sibling = { id: "wi_99", number: 99, flagged: true, flag: { name: "keys" } };
  const batch17 = (commit) => ({
    id: "b17",
    number: 17,
    status: "used",
    items: [88],
    usedAt: "2026-12-14T12:00:00Z",
    release: { branch: "release/b17-x", commit, flags: ["keys"] },
  });

  it("the batch #17 history in git: the release commit's dev holds the sibling batch at dev", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "release-cut-"));
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    git("init", "-q", "-b", "fleet/dev");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    const write = (stage) =>
      NodeFS.writeFileSync(NodePath.join(dir, "release-flags.json"), file({ keys: { stage } }));
    write("dev");
    git("add", ".");
    git("commit", "-q", "-m", "base");
    git("checkout", "-q", "-b", "release/b17-x");
    write("everyone");
    git("commit", "-qam", "Release batch #17: flags on");
    write("dev");
    git("commit", "-qam", "Put #88 back to dev");
    const fix = git("rev-parse", "HEAD");
    git("checkout", "-q", "fleet/dev");
    const plan = batchStagePlan([item88, sibling], [99], {}, { keys: "everyone" }, [batch17(fix)], {
      readStage: gitStageReader(dir),
    });
    expect(plan.stages).toEqual({ keys: "dev" });
    expect(plan.conflicts[0].leftOut).toEqual([
      { number: 88, stage: "dev", why: `shipped at it in batch #17 (${fix.slice(0, 10)})` },
    ]);
    // An unknown commit can't be read: null, after trying to fetch it.
    expect(gitStageReader(dir)({ commit: "0123456789abcdef" }, "keys")).toBeNull();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("the release commit beats the stages the cut recorded", () => {
    const recorded = {
      ...batch17("abcdef1234"),
      release: { ...batch17("abcdef1234").release, stages: { keys: "everyone" } },
    };
    const stages = batchStages([item88, sibling], [99], {}, {}, [recorded], {
      readStage: () => "me",
    });
    expect(stages).toEqual({ keys: "me" });
  });

  it("unreadable, nothing recorded: the narrower of the flag now and the approval, marked unknown", () => {
    const unreadable = { readStage: () => null };
    const plan = batchStagePlan(
      [item88, sibling],
      [99],
      {},
      { keys: "dev" },
      [batch17("abcdef1234")],
      unreadable,
    );
    expect(plan.stages).toEqual({ keys: "dev" });
    expect(plan.conflicts[0].leftOut[0].why).toMatch(/stage unknown .*assumed dev/);
    const approvedMe = { ...item88, flag: { ...item88.flag, approved: "me" } };
    expect(
      batchStages(
        [approvedMe, sibling],
        [99],
        {},
        { keys: "everyone" },
        [batch17("abcdef1234")],
        unreadable,
      ),
    ).toEqual({ keys: "me" });
    // No release record at all (a deploy before release branches): the same, never everyone.
    const bare = { ...batch17(undefined), release: undefined };
    expect(batchStages([item88, sibling], [99], {}, {}, [bare], unreadable)).toEqual({
      keys: "dev",
    });
  });
});

// Batch #28 couldn't be cut at an earlier commit: an unswitched item merged after it still counted.
describe("release cut at an earlier commit: only unswitched work it holds counts", () => {
  const unswitched = (number, merges) => ({
    number,
    title: `Item ${number}`,
    status: "agent",
    flagged: false,
    merges: merges.map((sha) => ({ sha })),
  });

  it("the batch #28 case, in a real repo: work merged after --at doesn't count; work before does", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cut-scope-"));
    const git = (...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    const commit = (message) => {
      git(
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        message,
      );
      return git("rev-parse", "HEAD");
    };
    try {
      git("init", "-q");
      const before = commit("an unswitched item merged before the cut commit");
      const cutAt = commit("the cut commit (--at)");
      const after = commit("#141 merged later");
      const batch = { items: [] };
      const riders = unbatchedUnflagged(
        [unswitched(140, [before]), unswitched(141, [after])],
        batch,
      );
      expect(riders.map((item) => item.number)).toEqual([140, 141]);
      const held = ridersAtCommit(riders, cutAt, gitIsAncestor(dir));
      expect(held.map(({ item }) => item.number)).toEqual([140]);
      expect(held[0].why).toMatch(/holds its merge/);
      expect(ridersAtCommit(riders.slice(1), cutAt, gitIsAncestor(dir))).toEqual([]);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    { name: "no merge recorded", merges: [], answer: false, why: /no merge commit is recorded/ },
    { name: "git can't tell", merges: ["abc"], answer: null, why: /couldn't tell/ },
    { name: "one of two merges is in", merges: ["a", "b"], answer: "a", why: /holds its merge/ },
  ])("$name: still blocks, naming why", ({ merges, answer, why }) => {
    const isAncestor = (sha) => (typeof answer === "string" ? sha === answer : answer);
    const [held] = ridersAtCommit([unswitched(9, merges)], "f".repeat(40), isAncestor);
    expect(held.item.number).toBe(9);
    expect(held.why).toMatch(why);
  });
});

// The auditor's replay: --at origin/<dev> is stale (A); the scope check's fetch moves it to B, which
// carries the unswitched work the check left out. The cut must still be at A.
describe("release cut: the cut commit is resolved once", () => {
  it("a fetch during the scope check doesn't move the cut off the commit it checked", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cut-once-"));
    const run = (cwd, ...args) =>
      NodeChildProcess.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    const commit = (cwd, message, files = {}) => {
      for (const [name, text] of Object.entries(files)) {
        NodeFS.writeFileSync(NodePath.join(cwd, name), text);
        run(cwd, "add", name);
      }
      run(
        cwd,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        message,
      );
      return run(cwd, "rev-parse", "HEAD");
    };
    const origin = NodePath.join(root, "origin");
    const clone = NodePath.join(root, "clone");
    try {
      NodeFS.mkdirSync(origin);
      run(origin, "init", "-q", "-b", "dev");
      const flags = file({ wi_7: { stage: "dev", what: "x", item: "#7 x" } });
      const a = commit(origin, "A: the batch's work", { "release-flags.json": flags });
      run(root, "clone", "-q", origin, clone);
      const b = commit(origin, "B: unswitched work merged later", { "later.txt": "unflagged" });

      const base = resolveCutBase(clone, "origin/dev");
      expect(base).toBe(a);
      const rider = {
        number: 9,
        title: "Later",
        status: "agent",
        flagged: false,
        merges: [{ sha: b }],
      };
      // The check can't see B yet, so it fetches: origin/dev now names B. B isn't in A: no rider.
      expect(ridersAtCommit([rider], base, gitIsAncestor(clone))).toEqual([]);
      expect(resolveCutBase(clone, "origin/dev")).toBe(b);

      const cut = cutReleaseBranch({
        cwd: clone,
        base,
        branch: "release/b1-x",
        names: ["wi_7"],
        message: "Release batch #1",
        tmpIndex: NodePath.join(root, "index"),
      });
      expect(cut.from).toBe(a);
      // merge-base exits 1 when B isn't an ancestor of the cut.
      const holdsB = () => {
        try {
          run(clone, "merge-base", "--is-ancestor", b, cut.commit);
          return true;
        } catch (error) {
          if (error.status === 1) return false;
          throw error;
        }
      };
      expect(holdsB()).toBe(false);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("the desk's cut resolves --at once and hands only that sha on", () => {
    const desk = NodeFS.readFileSync(NodePath.join(import.meta.dirname, "desk.mjs"), "utf8");
    const cutPath = desk.slice(
      desk.indexOf("resolveCutBase(cwd"),
      desk.indexOf("cutReleaseBranch({"),
    );
    expect(desk.match(/options\.at \|\| "HEAD"/g)).toHaveLength(1);
    expect(cutPath).toContain("ridersAtCommit(riders, base,");
    expect(cutPath).toContain("flagStagesAt(cwd, base)");
  });

  it("a ref git can't find refuses, naming it", () => {
    expect(() => resolveCutBase(NodeOS.tmpdir(), "no-such-ref")).toThrow(/can't find no-such-ref/);
  });
});

describe("#245: an item's flag after its first one shipped", () => {
  const item = { id: "e3c5fc2a027f-ok", number: 239, flagged: true };
  const used = (number, flags) => ({ number, status: "used", items: [239], release: { flags } });

  it("an unshipped flag gives the brief nothing extra", () => {
    expect(flagShippedOf(item, { batches: [] })).toEqual({});
    expect(flagShippedOf(item, { batches: [used(104, ["other"])] })).toEqual({});
  });

  it("a shipped flag names the follow-up's, past any follow-up that shipped too", () => {
    expect(flagShippedOf(item, { batches: [used(105, [item.id])] })).toEqual({
      next: `${item.id}-2`,
      shippedIn: 105,
    });
    const named = { ...item, flag: { name: `${item.id}-2` } };
    const batches = [used(105, [item.id]), used(107, [`${item.id}-2`])];
    expect(flagShippedOf(named, { batches })).toEqual({ next: `${item.id}-3`, shippedIn: 107 });
    // A flag a staged cut left at dev isn't in release.flags: still unshipped.
    expect(flagShippedOf(item, { batches: [{ ...used(105, []), status: "approved" }] })).toEqual(
      {},
    );
  });

  it("the cut finds batch items naming a flag release-flags.json lacks", () => {
    const items = [
      item,
      { id: "wi_2", number: 2, flagged: true },
      { id: "wi_3", number: 3, flagged: false },
    ];
    const text = file({ wi_2: { stage: "dev" } });
    expect(batchFlagsMissing(items, [239, 2, 3], text)).toEqual([{ number: 239, name: item.id }]);
    const renamed = [{ ...item, flag: { name: "b239f0110a5e-ok" } }, ...items.slice(1)];
    expect(batchFlagsMissing(renamed, [239, 2], file({ wi_2: {}, "b239f0110a5e-ok": {} }))).toEqual(
      [],
    );
  });
});
