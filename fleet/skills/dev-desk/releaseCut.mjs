// #69, contract decision 4: a release branch is cut from the dev branch at one commit with only
// the batch's flags turned on, so unpassed work rides along dark. The deploy runs from that
// branch, so the dev branch keeps taking merges. Pure JSON work plus git plumbing (no checkout:
// the dev thread's worktree is never touched).
import * as NodeChildProcess from "node:child_process";

export const FLAGS_FILE = "release-flags.json";

/** The flag a Work Item's work ships behind: its own id unless the agent named one. */
export const itemFlagName = (item) => item?.flag?.name ?? item?.id ?? null;

/** The used batch that already shipped flag `name` to everyone (its entry then cleaned up). */
export const shippedBatch = (name, batches) =>
  (batches ?? []).find((b) => b.status === "used" && (b.release?.flags ?? []).includes(name)) ??
  null;

/**
 * The flag a follow-up goes behind once the item's own flag shipped: `<id>-2`, `-3`, ... the
 * first no used batch shipped.
 */
export function followUpFlagName(item, batches) {
  for (let n = 2; ; n++) {
    const name = `${item.id}-${n}`;
    if (!shippedBatch(name, batches)) return name;
  }
}

/**
 * What a helper's brief says about the item's flag: `{}` while its flag is unshipped, else
 * the follow-up flag to record (`next`) and the batch that shipped the first (`shippedIn`).
 */
export function flagShippedOf(item, { batches } = {}) {
  const shipped = shippedBatch(itemFlagName(item), batches);
  return shipped ? { next: followUpFlagName(item, batches), shippedIn: shipped.number } : {};
}

/** The batch's items whose flag the release-flags.json text doesn't have. */
export function batchFlagsMissing(items, numbers, fileText) {
  const flags = JSON.parse(fileText).flags ?? {};
  const byNumber = new Map((items ?? []).map((item) => [item.number, item]));
  return (numbers ?? [])
    .map((n) => byNumber.get(n))
    .filter((item) => item && itemBehindFlag(item) && !flags[itemFlagName(item)])
    .map((item) => ({ number: item.number, name: itemFlagName(item) }));
}

/** Whether the item's work sits behind its flag (not switched off, not named unflaggable). */
export const itemBehindFlag = (item) => item?.flagged !== false && !item?.unflaggable;

/** The flags a batch turns on: one per batch item that sits behind its flag. */
export function batchFlags(items, numbers) {
  const byNumber = new Map((items ?? []).map((item) => [item.number, item]));
  return (numbers ?? [])
    .map((n) => byNumber.get(n))
    .filter((item) => item && itemBehindFlag(item))
    .map(itemFlagName)
    .filter(Boolean);
}

const STAGE_RANK = { dev: 0, me: 1, everyone: 2 };

const lower = (a, b) => (STAGE_RANK[b] < STAGE_RANK[a] ? b : a);

/**
 * The stage flag `name` shipped at in used batch `b`: release-flags.json at its release commit
 * (`readStage`), else the stage its cut recorded, else unknown (null).
 */
function shippedStage(b, name, readStage) {
  const read = b.release?.commit && readStage ? readStage(b.release, name) : null;
  if (read in STAGE_RANK)
    return {
      stage: read,
      why: `shipped at it in batch #${b.number} (${String(b.release.commit).slice(0, 10)})`,
    };
  const recorded = b.release?.stages?.[name];
  if (recorded in STAGE_RANK)
    return { stage: recorded, why: `shipped at it in batch #${b.number}` };
  return null;
}

/**
 * Each time `item` went out on flag `name`: every used batch carrying it, at its deploy-done
 * time. A stage nothing can establish is the narrower of the flag's stage now and the item's
 * approval, marked unknown: never everyone by default.
 */
function shipEvents(item, name, batches, { now, readStage }) {
  const approval =
    item.flag?.approvedAt && item.flag.approved in STAGE_RANK ? item.flag.approved : null;
  return (batches ?? [])
    .filter((b) => b.status === "used" && (b.items ?? []).includes(item.number))
    .map((b) => {
      const known = shippedStage(b, name, readStage);
      if (known) return { at: b.usedAt ?? b.decidedAt ?? "", ...known };
      const guess = approval ? lower(now ?? "dev", approval) : (now ?? "dev");
      return {
        at: b.usedAt ?? b.decidedAt ?? "",
        stage: guess,
        why: `shipped in batch #${b.number}, stage unknown (release commit unreadable): assumed ${guess}`,
      };
    });
}

/**
 * How far another item on flag `name`, outside the batch, lets the flag go: its latest event
 * decides, a ship (shipEvents) or Rigo's latest stage approval on its card; reverted, nothing.
 * With no event: shipped outside batches, the flag's stage now else everyone; unshipped, the
 * flag's stage now else dev. `current` is each flag's stage at the cut's base.
 */
function outsideCap(item, name, current, batches, readStage) {
  if (item.reverted) return null;
  const now = current[name] in STAGE_RANK ? current[name] : null;
  const events = shipEvents(item, name, batches, { now, readStage });
  if (item.flag?.approvedAt && item.flag.approved in STAGE_RANK)
    events.push({
      at: item.flag.approvedAt,
      stage: item.flag.approved,
      why: "approved on its card",
    });
  const latest = events.reduce((last, e) => (!last || e.at >= last.at ? e : last), null);
  if (latest) return { stage: latest.stage, why: latest.why };
  if (item.deployedAt || item.live)
    return { stage: now ?? "everyone", why: now ? "shipped; the flag's stage now" : "shipped" };
  return { stage: now ?? "dev", why: "not shipped; the flag's stage now" };
}

/**
 * Reads flag `name`'s stage from release-flags.json at a release's commit, fetching the commit
 * (or its release branch) from origin when it isn't here. null when it can't be read.
 */
export function gitStageReader(cwd) {
  const files = new Map();
  const show = (commit) => {
    try {
      return JSON.parse(git(cwd, ["show", `${commit}:${FLAGS_FILE}`])).flags ?? {};
    } catch {
      return null;
    }
  };
  return (release, name) => {
    const commit = String(release?.commit ?? "");
    if (!/^[0-9a-f]{7,40}$/.test(commit)) return null;
    if (!files.has(commit)) {
      let flags = show(commit);
      if (flags === null) {
        for (const args of [
          ["fetch", "--quiet", "origin", commit],
          ...(release.branch
            ? [
                [
                  "fetch",
                  "--quiet",
                  "origin",
                  `+refs/heads/${release.branch}:refs/remotes/origin/${release.branch}`,
                ],
              ]
            : []),
        ]) {
          try {
            git(cwd, args);
          } catch {
            continue;
          }
          flags = show(commit);
          if (flags !== null) break;
        }
      }
      files.set(commit, flags);
    }
    return files.get(commit)?.[name]?.stage ?? null;
  };
}

/**
 * Each batch flag's stage, and where items disagree. In the batch, an explicit stage (--stage by
 * item number, or Rigo's approval) beats the implied everyone and the most restrictive one wins.
 * Every other item on the flag caps it (outsideCap), so neither batch order nor leaving an item
 * out can switch on work Rigo kept narrower.
 */
export function batchStagePlan(
  items,
  numbers,
  overrides = {},
  current = {},
  batches = [],
  { readStage = null } = {},
) {
  const byNumber = new Map((items ?? []).map((item) => [item.number, item]));
  const inBatch = new Set(numbers ?? []);
  const wants = new Map();
  for (const n of numbers ?? []) {
    const item = byNumber.get(n);
    const name = item && itemBehindFlag(item) ? itemFlagName(item) : null;
    if (!name) continue;
    const approved = item.flag?.approvedAt ? item.flag.approved : null;
    const explicit = [overrides[n], approved].find((stage) => stage in STAGE_RANK) ?? null;
    wants.set(name, [...(wants.get(name) ?? []), { number: n, stage: explicit }]);
  }
  const stages = {};
  const conflicts = [];
  for (const [name, list] of wants) {
    const explicit = list.filter((entry) => entry.stage).map((entry) => entry.stage);
    let stage = explicit.length ? explicit.reduce(lower) : "everyone";
    const heldBack = [];
    for (const item of items ?? []) {
      if (inBatch.has(item.number) || !itemBehindFlag(item) || itemFlagName(item) !== name)
        continue;
      const cap = outsideCap(item, name, current, batches, readStage);
      if (!cap || cap.stage === "everyone") continue;
      heldBack.push({ number: item.number, ...cap });
      stage = lower(stage, cap.stage);
    }
    stages[name] = stage;
    const said = new Set(list.map((entry) => entry.stage ?? "everyone"));
    if (said.size > 1 || heldBack.length)
      conflicts.push({
        name,
        stage,
        items: list.map((entry) => ({
          number: entry.number,
          stage: entry.stage ?? "everyone (default)",
        })),
        ...(heldBack.length ? { leftOut: heldBack } : {}),
      });
  }
  return { stages, conflicts };
}

/** The stage each of a batch's flags ships at (batchStagePlan without the conflicts). */
export const batchStages = (
  items,
  numbers,
  overrides = {},
  current = {},
  batches = [],
  options = {},
) => batchStagePlan(items, numbers, overrides, current, batches, options).stages;

/** The cut's --stage value ("88=dev,90=me") by item number; throws on a bad entry. */
export function parseStages(value) {
  const out = {};
  for (const part of String(value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)) {
    const match = /^#?(\d+)=(dev|me|everyone)$/.exec(part);
    if (!match)
      throw new Error(`--stage takes <item #>=dev|me|everyone, comma separated; not "${part}".`);
    out[Number(match[1])] = match[2];
  }
  return out;
}

/**
 * 0fecf16fd5b6: the cut refuses while the dev branch carries unflagged work (merged, test or done;
 * stashed counts, only reverted or live doesn't) that isn't in the approved batch or carried by
 * "Deploy anyway".
 */
export function unbatchedUnflagged(items, batch) {
  const inBatch = new Set([...(batch?.items ?? []), ...(batch?.bypass?.carried ?? [])]);
  return (items ?? []).filter(
    (item) =>
      !itemBehindFlag(item) &&
      !inBatch.has(item.number) &&
      // #98: a merge noted on the item counts even after a later check-in (a shared item).
      (item.progress?.stage === "merged" ||
        (item.merges ?? []).length > 0 ||
        item.status === "test" ||
        item.status === "done") &&
      !item.reverted &&
      !item.deployedAt &&
      !item.live,
  );
}

/**
 * The cut's base as a full sha, resolved once: `--at` (else HEAD) may be a ref that a later fetch
 * moves, so everything after (the scope check, stages, the branch, what the hub records) uses this.
 */
export function resolveCutBase(cwd, at = "HEAD") {
  try {
    return git(cwd, ["rev-parse", "--verify", `${at}^{commit}`]);
  } catch {
    throw new Error(`git can't find ${at} here.`);
  }
}

/**
 * Of `riders` (unbatchedUnflagged), those the cut `commit` holds, each with why it still blocks.
 * One merged after the commit (no recorded merge is its ancestor) isn't in the release, so it
 * doesn't count; no merge recorded, or git can't tell (`isAncestor` null), still blocks.
 */
export function ridersAtCommit(riders, commit, isAncestor) {
  const at = `the cut commit ${String(commit).slice(0, 10)}`;
  return riders.flatMap((item) => {
    const shas = (item.merges ?? []).map((entry) => entry?.sha).filter(Boolean);
    if (shas.length === 0)
      return [{ item, why: "no merge commit is recorded on it, so the cut can't tell" }];
    const answers = shas.map((sha) => isAncestor(sha, commit));
    if (answers.some((answer) => answer === true)) return [{ item, why: `${at} holds its merge` }];
    if (answers.every((answer) => answer === false)) return [];
    return [{ item, why: `git couldn't tell whether ${at} holds its merge` }];
  });
}

/**
 * The release-flags.json text for the release branch: each of `names` at its stage in `stages`
 * (default "everyone": on for everyone on live); every other flag keeps its stage, so unpassed
 * work stays at "dev" (dark). `on` lists the names whose stage changed; `missing` the names the
 * file doesn't have (that item's work isn't gated in the code).
 */
export function releaseFlagsText(fileText, names, stages = {}) {
  const file = JSON.parse(fileText);
  const flags = file.flags ?? {};
  const on = [];
  const missing = [];
  for (const name of names) {
    if (!flags[name]) {
      missing.push(name);
      continue;
    }
    const stage = stages[name] ?? "everyone";
    if (flags[name].stage !== stage) on.push(name);
    flags[name] = { ...flags[name], stage };
  }
  return { text: `${JSON.stringify({ ...file, flags }, null, 2)}\n`, on, missing };
}

/** The flags a shipped batch leaves for the cleanup commit: entries at "everyone" it turned on. */
export function shippedFlags(fileText, names) {
  const flags = JSON.parse(fileText).flags ?? {};
  return names.filter((name) => flags[name]);
}

function git(cwd, args, input, env) {
  return NodeChildProcess.execFileSync("git", args, {
    cwd,
    input,
    env: { ...process.env, ...env },
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

/**
 * Makes `branch` at `base` plus one commit that turns `names` on in release-flags.json (no commit
 * when the repo has no flags file or nothing changes). Never checks anything out. Returns the
 * branch's commit and what it turned on.
 */
export function cutReleaseBranch({ cwd, base, branch, names, message, tmpIndex, stages = {} }) {
  const from = git(cwd, ["rev-parse", "--verify", `${base}^{commit}`]);
  if (git(cwd, ["branch", "--list", branch]))
    throw new Error(`Branch ${branch} already exists; it was cut before.`);
  let fileText = null;
  try {
    fileText = git(cwd, ["show", `${from}:${FLAGS_FILE}`]);
  } catch {
    fileText = null;
  }
  let commit = from;
  let result = { on: [], missing: [...names], noFile: fileText === null };
  if (fileText !== null) {
    const flags = releaseFlagsText(fileText, names, stages);
    result = { on: flags.on, missing: flags.missing, noFile: false };
    if (flags.on.length > 0) {
      const blob = git(cwd, ["hash-object", "-w", "--stdin"], flags.text);
      const env = { GIT_INDEX_FILE: tmpIndex };
      git(cwd, ["read-tree", from], undefined, env);
      git(
        cwd,
        ["update-index", "--add", "--cacheinfo", `100644,${blob},${FLAGS_FILE}`],
        undefined,
        env,
      );
      const tree = git(cwd, ["write-tree"], undefined, env);
      commit = git(cwd, ["commit-tree", tree, "-p", from, "-F", "-"], message);
    }
  }
  git(cwd, ["branch", branch, commit]);
  return { from, commit, ...result };
}

const isAncestor = (cwd, older, newer) => {
  try {
    git(cwd, ["merge-base", "--is-ancestor", older, newer]);
    return true;
  } catch {
    return false;
  }
};

/**
 * Checks a fix on a batch's release branch before the hub moves its release commit: `at`
 * is a commit on origin's copy of `branch` (fetched just before; never the local branch) that
 * descends from the recorded commit. Returns the full sha; throws with the reason otherwise.
 */
export function checkReleaseFix({ cwd, branch, recorded, at }) {
  const resolve = (ref) => {
    try {
      return git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    } catch {
      return null;
    }
  };
  const commit = resolve(at);
  if (!commit) throw new Error(`${at} isn't a commit here (fetch the release branch first).`);
  const was = resolve(recorded);
  if (!was) throw new Error(`The recorded release commit ${recorded} isn't here; fetch it first.`);
  if (commit === was) throw new Error(`The batch already records ${recorded.slice(0, 10)}.`);
  // Fail closed: only origin's copy counts (the release scripts deploy what origin has), never a
  // local branch that may hold unpushed commits.
  const ref = `refs/remotes/origin/${branch}`;
  const tip = resolve(ref);
  if (!tip)
    throw new Error(
      `origin has no ${branch} here: push the release branch first (git push origin ${branch}).`,
    );
  if (!isAncestor(cwd, commit, tip))
    throw new Error(
      `${commit.slice(0, 10)} isn't on origin's ${branch} (at ${tip.slice(0, 10)}): push the release branch first (git push origin ${branch}).`,
    );
  if (!isAncestor(cwd, was, commit))
    throw new Error(
      `${commit.slice(0, 10)} doesn't descend from the recorded release commit ${was.slice(0, 10)}; a fix goes on top of it.`,
    );
  return commit;
}

const ITEM_PASSED = (item) => item?.status === "done" && !item.wontDo;

/** The release commit of the last batch that went live here, or null. */
const liveCommit = (state) =>
  (state?.batches ?? []).findLast((b) => b.status === "used" && b.release?.commit)?.release
    .commit ?? null;

/**
 * Riders that passed before the rolling release was on (the view's `nextRelease.earlier`): most are
 * live with no record, so one stays only when git shows the cut holds it and the last live release
 * doesn't.
 */
export function ridersNotLive(riders, state, commit, isAncestor) {
  const earlier = new Set(state?.nextRelease?.earlier ?? []);
  const live = liveCommit(state);
  return riders.filter((item) => {
    if (!earlier.has(item.number)) return true;
    const shas = (item.merges ?? []).map((entry) => entry?.sha).filter(Boolean);
    const inCut = shas.some((sha) => isAncestor(sha, commit) === true);
    return inCut && !(live && shas.every((sha) => isAncestor(sha, live) === true));
  });
}

/**
 * For deploy start, which unflagged unpassed merged items each cut batch's
 * release commit holds. `isAncestor(sha, commit)` answers true, false, or null (git couldn't tell).
 * One entry per release commit: `{ commit, items: [{ item, shas, verdict, why? }] }`, verdict
 * "inside", "outside" or "unknown". The hub lets an item through only on "outside".
 */
export function releaseMergeChecks(state, isAncestor) {
  const items = (state?.items ?? []).filter(
    (item) =>
      // As the hub reads it: only `flagged: true` is behind a flag.
      (item.flagged !== true || item.unflaggable) &&
      // Passed ones too, until they're live: one the release doesn't list can't ride along unseen.
      !(ITEM_PASSED(item) && (item.deployedAt || item.live)) &&
      !item.reverted &&
      (item.merges ?? []).some((entry) => entry?.sha),
  );
  const live = liveCommit(state);
  const commits = [
    ...new Set(
      (state?.batches ?? [])
        .filter((b) => b.status === "approved" && b.release?.commit)
        .map((b) => b.release.commit),
    ),
  ];
  return commits.map((commit) => ({
    commit,
    items: items.map((item) => {
      const shas = item.merges.map((entry) => entry?.sha).filter(Boolean);
      const answers = shas.map((sha) => isAncestor(sha, commit));
      if (answers.some((answer) => answer === true))
        return {
          item: item.number,
          shas,
          verdict: "inside",
          // Already in the last release that went live, so this one can't make it any more live.
          ...(live && shas.every((sha) => isAncestor(sha, live) === true) ? { live: true } : {}),
        };
      if (answers.every((answer) => answer === false))
        return { item: item.number, shas, verdict: "outside" };
      return {
        item: item.number,
        shas,
        verdict: "unknown",
        why: "git couldn't find a merge commit here",
      };
    }),
  }));
}

/**
 * `git merge-base --is-ancestor` in `cwd`: true, false, or null when git can't tell. "Not an
 * ancestor" counts only on a full history: a shallow checkout can't see the ancestry, so it is
 * deepened from origin once, and stays "can't tell" (null, which blocks) if that fails.
 */
export function gitIsAncestor(cwd) {
  let fetched = false;
  let deepened = false;
  const shallow = () => {
    try {
      return git(cwd, ["rev-parse", "--is-shallow-repository"]) !== "false";
    } catch {
      return true;
    }
  };
  const ask = (sha, commit) => {
    try {
      git(cwd, ["merge-base", "--is-ancestor", sha, commit]);
      return true;
    } catch (error) {
      return error.status === 1 ? false : null;
    }
  };
  // A "no" stands only on a full history; a shallow one is deepened once, else can't tell.
  const settled = (sha, commit) => {
    const answer = ask(sha, commit);
    if (answer !== false || !shallow()) return answer;
    if (!deepened) {
      deepened = true;
      try {
        git(cwd, ["fetch", "--quiet", "--unshallow", "origin"]);
      } catch {
        return null;
      }
    }
    if (shallow()) return null;
    return ask(sha, commit);
  };
  return (sha, commit) => {
    const answer = settled(sha, commit);
    if (answer !== null || fetched) return answer;
    // A commit this checkout hasn't fetched yet (merged on the dev branch elsewhere): fetch once.
    fetched = true;
    try {
      git(cwd, ["fetch", "--quiet", "origin"]);
    } catch {
      return null;
    }
    return settled(sha, commit);
  };
}
