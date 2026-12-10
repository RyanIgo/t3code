// #69, contract decision 4: a release branch is cut from the dev branch at one commit with only
// the batch's flags turned on, so unpassed work rides along dark. The deploy runs from that
// branch, so the dev branch keeps taking merges. Pure JSON work plus git plumbing (no checkout:
// the dev thread's worktree is never touched).
import * as NodeChildProcess from "node:child_process";

export const FLAGS_FILE = "release-flags.json";

/** The flag a Work Item's work ships behind: its own id unless the agent named one. */
export const itemFlagName = (item) => item?.flag?.name ?? item?.id ?? null;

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

/**
 * Auditor contract break 0fecf16fd5b6: a cut at a dev commit carries every merge on it, and work
 * with no release flag ships live. So the cut refuses while the dev branch carries such work
 * (merged, test or done; not reverted, stashed or already live) that isn't in the approved batch
 * and that Rigo's "Deploy anyway" didn't carry. Passed or not: it isn't in what he approved.
 */
export function unbatchedUnflagged(items, batch) {
  const inBatch = new Set([...(batch?.items ?? []), ...(batch?.bypass?.carried ?? [])]);
  return (items ?? []).filter(
    (item) =>
      !itemBehindFlag(item) &&
      !inBatch.has(item.number) &&
      (item.progress?.stage === "merged" || item.status === "test" || item.status === "done") &&
      !item.reverted &&
      !item.stashed &&
      !item.deployedAt &&
      !item.live,
  );
}

/**
 * The release-flags.json text for the release branch: each of `names` at stage "everyone" (on for
 * everyone on live); every other flag keeps its stage, so unpassed work stays at "dev" (dark).
 * `missing` lists names the file doesn't have (that item's work isn't gated in the code).
 */
export function releaseFlagsText(fileText, names) {
  const file = JSON.parse(fileText);
  const flags = file.flags ?? {};
  const on = [];
  const missing = [];
  for (const name of names) {
    if (!flags[name]) {
      missing.push(name);
      continue;
    }
    if (flags[name].stage !== "everyone") on.push(name);
    flags[name] = { ...flags[name], stage: "everyone" };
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
export function cutReleaseBranch({ cwd, base, branch, names, message, tmpIndex }) {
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
    const flags = releaseFlagsText(fileText, names);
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
