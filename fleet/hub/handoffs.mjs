// Fleet hub (#98, agents own their hand-offs): the gaps between the dev thread, its helpers, the
// release helper, the auditor and Rigo, closed without asking Rigo again. Behind release flag
// 6f4e344c8150: on a preview hub, and on live once a release batch turns the flag on.
// HUB_HANDOFFS=on|off overrides (tests). Pure.

export const HANDOFFS_FLAG = "6f4e344c8150";

/** Whether #98's hand-off rules are on (oneAskOn's pattern). */
export function handoffsOn({ environment, flags, override }) {
  if (override === "on") return true;
  if (override === "off") return false;
  if (environment === "preview") return true;
  const stage = flags?.flags?.[HANDOFFS_FLAG]?.stage;
  return stage === "everyone" || stage === "me";
}

const SHA = /^[0-9a-f]{7,40}$/i;

/** Two commit ids name the same commit: equal, or one a prefix of the other (7+ characters). */
export function sameBuild(a, b) {
  const x = String(a ?? "")
    .trim()
    .toLowerCase();
  const y = String(b ?? "")
    .trim()
    .toLowerCase();
  if (!SHA.test(x) || !SHA.test(y)) return false;
  return x.startsWith(y) || y.startsWith(x);
}

/**
 * #98 gap 2: why an auditor's verdict can't count, or null. A verdict names the build it
 * re-checked (`audit confirm|dispute --build <sha>`); it counts only for the item's current check.
 */
export function verdictBuildError(item, build) {
  const want = item?.check?.build ?? null;
  const given = String(build ?? "").trim();
  if (!given)
    return `Refused: say which build you re-checked (--build ${want ?? "<sha>"}); #${item?.number} has its agent check at ${want}.`;
  if (!SHA.test(given)) return "Refused: --build is a commit sha.";
  if (!sameBuild(given, want))
    return `Refused: your verdict is for ${given}, but #${item?.number}'s agent check is now at ${want}. Re-check that build, then confirm or dispute it with --build ${want}.`;
  return null;
}

/** The chats building an item: its current helper and the others that share it (#98 gap 6). */
export function itemHelpers(item) {
  const threads = new Set();
  if (item?.helper?.thread) threads.add(item.helper.thread);
  for (const entry of item?.helpers ?? []) if (entry?.thread) threads.add(entry.thread);
  return threads;
}

/** #98 gap 4: whether `actor` is a helper of this item (current, or one sharing it). */
export const isItemHelper = (item, actor) => Boolean(actor) && itemHelpers(item).has(actor);

export const MAX_SHARED_HELPERS = 6;

/**
 * #98 gap 6: several helpers may share one item, each owning a named part. Keeps every helper
 * that checked in (newest last), with the part the dev thread named for it, so none drops out
 * when another checks in. In place on `item`.
 */
export function noteSharedHelper(item, actor, at) {
  if (!actor) return;
  const list = (item.helpers ?? []).filter((entry) => entry?.thread);
  const known = list.find((entry) => entry.thread === actor);
  if (known) known.lastAt = at;
  else list.push({ thread: actor, since: at, lastAt: at, part: null });
  item.helpers = list.slice(-MAX_SHARED_HELPERS);
}

/** "helper" progress from the dev thread naming a helper's part: "<thread id>: <part>". */
export function helperPart(text) {
  // A chat id has a colon (thread:…) or is a long id; "helper-98 branch" is not one.
  const match = /^\s*(\S{8,200}?)\s*:\s+(.+)$/.exec(String(text ?? ""));
  if (!match || !/^[\w:%.-]+$/.test(match[1])) return null;
  if (!match[1].includes(":") && match[1].length < 20) return null;
  return { thread: match[1], part: match[2].trim().slice(0, 200) };
}

const MERGE_PREFIX = "Merged into the dev branch at ";
const NOTE_SHA = /^Merged into the dev branch at ([0-9a-f]{7,40})\b/i;
const LEADING_SHA = /^\s*([0-9a-f]{7,40})\b[\s:,;—-]*(.*)$/is;

/** The commit a "Merged into the dev branch at <sha>" note names, or null. */
export const mergeNoteSha = (text) => NOTE_SHA.exec(String(text ?? ""))?.[1]?.toLowerCase() ?? null;

/** The commit a `progress merged "<sha>: <what>"` line starts with, and the rest. */
export function progressMerge(text) {
  const match = LEADING_SHA.exec(String(text ?? ""));
  if (!match) return null;
  return { sha: match[1].toLowerCase(), rest: match[2].trim() };
}

/** Whether the item already has a merge note for `sha` (any author). */
export function hasMergeNote(item, sha) {
  return (item?.comments ?? []).some(
    (comment) => comment.kind === "note" && sameBuild(mergeNoteSha(comment.text), sha),
  );
}

/**
 * #98 (auditor dispute): each merge into the dev branch, kept on the item so a later check-in
 * (another helper's "building" on a shared item) never clears it. In place on `item`.
 */
export function noteMerge(item, sha, actor, at) {
  if (!sha) return;
  const merges = item.merges ?? [];
  // The first report of a commit says who merged it; a repeat (a retry, the dev thread's
  // hand-back) never changes that.
  if (merges.some((entry) => sameBuild(entry.sha, sha))) return;
  item.merges = [...merges, { sha: String(sha).toLowerCase(), actor: actor ?? null, at }].slice(
    -10,
  );
}

/** Whether the item's work is on the dev branch by its check-ins: a merge noted, or progress. */
export const hasMerged = (item) =>
  item?.progress?.stage === "merged" || (item?.merges ?? []).length > 0;

/**
 * #98 (auditor dispute): the helper whose merge a plumbing check is about: the helper merge at
 * the check's build, else the newest helper merge made before the check; else the item's helper
 * when no merge was noted. Never another helper sharing the item.
 */
export function mergeHelperFor(item, check) {
  const helpers = itemHelpers(item);
  const merges = (item?.merges ?? []).filter((entry) => entry.actor && helpers.has(entry.actor));
  const exact = merges.findLast((entry) => sameBuild(entry.sha, check?.build));
  if (exact) return exact.actor;
  const before = merges.filter((entry) => !check?.at || String(entry.at) <= String(check.at));
  if (before.length) return before.at(-1).actor;
  if (merges.length) return merges.at(-1).actor;
  return item?.helper?.thread ?? null;
}

/** The note the hub writes for a reported merge (#98 gap 5). */
export const mergeNoteText = (sha, rest) => `${MERGE_PREFIX}${sha}${rest ? `: ${rest}` : ""}`;

/**
 * #98 gap 3: the proposal's batch could never be cut: the dev branch carries merged work with no
 * flag (merged, test or done, stashed counts; only reverted or live doesn't) that it doesn't name.
 * The same rule as the cut guard (releaseCut.mjs unbatchedUnflagged), so the two never disagree.
 */
export function propositionRiders(items, numbers) {
  const inBatch = new Set(numbers ?? []);
  return (items ?? []).filter(
    (item) =>
      // As the cut reads it from the agent view: only `flagged: true` is behind a flag (items
      // made before flags existed, and ones Rigo switched off, are not).
      (item?.flagged !== true || Boolean(item?.unflaggable)) &&
      !inBatch.has(item.number) &&
      !item.general &&
      (hasMerged(item) || item.status === "test" || item.status === "done") &&
      !item.reverted &&
      !item.deployedAt &&
      !item.live,
  );
}

export const ridersError = (riders) =>
  `Refused: this batch couldn't be cut. The dev branch carries work with no release flag that it doesn't name, so it would ship live without Rigo's approval: ${riders.map((item) => `#${item.number} ${item.title}`).join("; ")}. Add ${riders.length === 1 ? "it" : "them"} to the batch (--items), or revert ${riders.length === 1 ? "its merge" : "their merges"} from the dev branch (then: items flag <n> reverted <revert commit sha>).`;
