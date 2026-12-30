// Release batches (#65, #68): Rigo's press makes one of the Next release (nextRelease.mjs), or
// approves one proposed before it; `deploy-start` binds an approved unused one and `deploy-done`
// uses it up. A batch is the dev thread's own; a helper can't propose or deploy one. Each step logs who and when.

const MAX_BATCHES = 30;
const MAX_LOG = 20;
export const MAX_ITEMS = 40;
const MAX_TEXT = 500;

import { agentPassed, disputedAfterCut } from "./agentCheck.mjs";
import { propositionRiders } from "./handoffs.mjs";
import {
  deployNextOn,
  nextNumber,
  nextReleaseSince,
  mayReleaseNow,
  namedBatch,
  runningDeploy,
  supersededBy,
  supersedeStale,
} from "./deployPick.mjs";
import { sameBuild } from "./handoffs.mjs";

const HELPER_THREAD = /^[\w:%.-]{8,200}$/;
const text = (value) =>
  typeof value === "string" ? value.trim().slice(0, MAX_TEXT) || null : null;

/** Passed: Done by Rigo's checks or an agent's recorded one, not closed as "Won't do". */
export const itemPassed = (item) => item?.status === "done" && !item.wontDo;

/**
 * #69: items merge behind their own flag, so unpassed work ships dark. One that can't (named with
 * `items flag <n> none`, or Rigo's switch off) would ship live, so once on the dev branch it
 * blocks every batch until it passes or is reverted (`items flag <n> reverted`).
 */
export const shipsUnflagged = (item) => item?.flagged === false || Boolean(item?.unflaggable);
const onDevBranch = (item) =>
  item.progress?.stage === "merged" ||
  // #98: a merge noted on the item counts even after a later check-in (a shared item).
  (item.merges ?? []).length > 0 ||
  item.status === "test" ||
  item.status === "done";

export const unflaggedBlockers = (state, batch = null) =>
  (state?.items ?? []).filter(
    (item) =>
      shipsUnflagged(item) &&
      // #89: Rigo ticked "Deploy anyway" naming it, so this batch carries it live on purpose.
      !(batch?.bypass?.carried ?? []).includes(item.number) &&
      onDevBranch(item) &&
      !itemPassed(item) &&
      !disputedAfterCut(batch, item) &&
      !item.reverted &&
      !item.stashed &&
      // Already live (a deploy carried it, or it went out before batches existed): another batch
      // can't make it any more live, so it no longer holds batches back. It still needs its card.
      !item.deployedAt &&
      !item.live,
  );
const blockerError = (blockers) =>
  `${blockers.map((item) => `#${item.number} ${item.title}`).join("; ")} can't sit behind a flag and hasn't passed, so it would ship live with any batch. It blocks the batch until it passes, or its merge is reverted from the dev branch (then: items flag <n> reverted <revert commit sha>).`;

const SHIP_STAGES = new Set(["dev", "me", "everyone"]);
/** A staged cut's flag stages, as sent: flag name to dev, me or everyone; null when none. */
function shipStages(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  for (const [name, stage] of Object.entries(raw).slice(0, MAX_ITEMS)) {
    const key = String(name).trim().slice(0, 80);
    if (key && SHIP_STAGES.has(stage)) out[key] = stage;
  }
  return Object.keys(out).length ? out : null;
}

const log = (batch, at, by, what, note) => {
  batch.log = [...(batch.log ?? []), { at, by, what, ...(note ? { note } : {}) }].slice(-MAX_LOG);
};

/** The approved batch that no deploy has used yet (one bound to an open deploy is in use). */
export function usableBatch(state, batchId, { fresh = false } = {}) {
  const batches = state?.batches ?? [];
  const open = (state?.deploys ?? []).find(
    (deploy) => deploy.status === "requested" || deploy.status === "running",
  );
  return (
    batches.findLast(
      (batch) =>
        batch.status === "approved" &&
        (batchId ? batch.id === batchId || String(batch.number) === String(batchId) : true) &&
        (!batch.deploy || batch.deploy === open?.id) &&
        // the running deploy's own batch isn't waiting for a press.
        !(fresh && batch.deploy && batch.deploy === runningDeploy(state)?.id) &&
        // one whose items all went out in a later batch is stale, never deployed again.
        !(fresh && supersededBy(state, batch)),
    ) ?? null
  );
}

/**
 * the batch a Deploy press without a named batch is for: the newest one still waiting
 * (approved and unused, or proposed), never an older approved one left behind.
 */
export function newestWaiting(state) {
  const usable = usableBatch(state, undefined, { fresh: true });
  const proposed = (state?.batches ?? []).findLast((b) => b.status === "proposed") ?? null;
  if (!usable || !proposed) return usable ?? proposed;
  return proposed.number > usable.number ? proposed : usable;
}

export function makeBatch(state, { at, id, by, items, summary }) {
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  const batch = {
    id,
    number: nextNumber(state),
    status: "proposed",
    summary,
    items,
    notPassed: items.filter((n) => !itemPassed(byNumber.get(n))),
    proposedAt: at,
    proposedBy: by,
    decidedAt: null,
    decidedBy: null,
    reason: null,
    deploy: null,
    usedAt: null,
    log: [],
  };
  log(batch, at, by, "proposed", summary);
  state.batches = [...(state.batches ?? []), batch].slice(-MAX_BATCHES);
  return batch;
}

/**
 * The batch ops. `who` is the actor for the audit: the chat's thread id for the agent, "rigo"
 * for Rigo. `rigo` says whether the request is Rigo's (the hub's owner check).
 */
export function changeBatches(state, body, { at, who, rigo, helper = false }) {
  state.batches ??= [];
  const op = body.op;
  if (helper && op !== "release-withdraw")
    return { error: "A helper never proposes or deploys a release batch; the dev thread does." };
  const batch = state.batches.find(
    (entry) => entry.id === body.batch || String(entry.number) === String(body.batch),
  );
  if (!batch) return { error: `No release batch ${body.batch ?? ""} in this chat.` };
  if (op === "release-snooze") {
    // Rigo's Later on a batch waiting for him: off Needs you until the time, then back.
    if (!rigo) return { error: "Only Rigo snoozes a release batch." };
    if (batch.status !== "proposed") return { error: `Batch #${batch.number} is ${batch.status}.` };
    const until = Date.parse(String(body.until ?? ""));
    if (!Number.isFinite(until)) return { error: "until is a date and time" };
    batch.snoozedUntil = new Date(until).toISOString();
    return { state, batch };
  }
  if (op === "release-approve" || op === "release-decline") {
    if (!rigo) return { error: "Only Rigo approves or declines a release batch." };
    if (batch.status !== "proposed") return { error: `Batch #${batch.number} is ${batch.status}.` };
    const blockers = op === "release-approve" ? unflaggedBlockers(state) : [];
    if (blockers.length) return { error: blockerError(blockers) };
    batch.status = op === "release-approve" ? "approved" : "declined";
    batch.decidedAt = at;
    batch.decidedBy = who;
    batch.reason = text(body.reason);
    log(batch, at, who, batch.status, batch.reason);
    return { state, batch };
  }
  if (op === "release-cut") {
    // #69: the dev thread cut the batch's release branch (`items release cut`): the dev branch at
    // one commit, with only the batch's flags turned on. The deploy runs from that commit.
    if (rigo) return { error: "The dev thread cuts the release branch." };
    if (batch.status !== "approved")
      return {
        error: `Batch #${batch.number} is ${batch.status}; cut a branch for an approved one.`,
      };
    const branch = text(body.branch);
    const commit =
      typeof body.commit === "string" && /^[0-9a-f]{7,40}$/.test(body.commit) ? body.commit : null;
    const from =
      typeof body.from === "string" && /^[0-9a-f]{7,40}$/.test(body.from) ? body.from : null;
    if (!branch || !commit) return { error: "A release cut names its branch and commit." };
    // A cut is recorded once. A fix on the release branch moves its commit with
    // `items release fix`, which checks the new commit and logs the move.
    if (batch.release)
      return {
        error: `Batch #${batch.number} already has release branch ${batch.release.branch} at ${batch.release.commit.slice(0, 10)}. After a fix on it: items release fix ${batch.number} --at <sha>.`,
      };
    const flagsOn = (Array.isArray(body.flags) ? body.flags : [])
      .map((name) => String(name).trim().slice(0, 80))
      .filter(Boolean)
      .slice(0, MAX_ITEMS);
    // A staged cut records each flag's stage (dev, me or everyone); `flags` are those at everyone.
    const stages = shipStages(body.stages);
    batch.release = {
      branch,
      commit,
      from,
      flags: flagsOn,
      ...(stages ? { stages } : {}),
      at,
      by: who,
    };
    const held = Object.entries(stages ?? {}).filter(([, stage]) => stage !== "everyone");
    log(
      batch,
      at,
      who,
      "release branch cut",
      `${branch} at ${commit.slice(0, 10)}${held.length ? `; staged: ${held.map(([name, stage]) => `${name} at ${stage}`).join(", ")}` : ""}`,
    );
    return { state, batch };
  }
  if (op === "release-fix") {
    // A fix committed on the batch's release branch (a build break found while releasing)
    // moves the commit the release scripts deploy. The desk checked in git that the new commit is
    // on that branch and descends from the recorded one; the hub checks it names that branch and
    // the commit it records now, so a stale or mistyped fix can't move it.
    if (rigo) return { error: "The dev thread records a fix on the release branch." };
    if (batch.status !== "approved")
      return {
        error: `Batch #${batch.number} is ${batch.status}; only an approved batch's release moves.`,
      };
    if (!batch.release)
      return {
        error: `Batch #${batch.number} has no release branch yet: items release cut ${batch.number}.`,
      };
    const sha = (value) =>
      typeof value === "string" && /^[0-9a-f]{7,40}$/.test(value) ? value : null;
    const commit = sha(body.commit);
    const previous = sha(body.previous);
    if (!commit || !previous)
      return { error: "A release fix names the new commit and the one it replaces." };
    const recorded = batch.release.commit;
    const same = (a, b) => a.startsWith(b) || b.startsWith(a);
    if (text(body.branch) !== batch.release.branch)
      return {
        error: `Batch #${batch.number}'s release branch is ${batch.release.branch}, not ${text(body.branch) || "(none named)"}.`,
      };
    if (!same(previous, recorded))
      return {
        error: `Batch #${batch.number} records ${recorded.slice(0, 10)}, not ${previous.slice(0, 10)}; read the batch again (items release show) and retry.`,
      };
    if (same(commit, recorded))
      return { error: `Batch #${batch.number} already records ${recorded.slice(0, 10)}.` };
    const reason = text(body.reason);
    batch.release = {
      ...batch.release,
      commit,
      fixes: [
        ...(batch.release.fixes ?? []),
        { from: recorded, commit, at, by: who, ...(reason ? { reason } : {}) },
      ].slice(-MAX_LOG),
    };
    log(
      batch,
      at,
      who,
      "release branch fixed",
      `${batch.release.branch}: ${recorded.slice(0, 10)} -> ${commit.slice(0, 10)}${reason ? ` (${reason})` : ""}`,
    );
    return { state, batch };
  }
  if (op === "release-hand") {
    // #84: the dev thread hands the approved, cut batch to a release helper (a background child),
    // so it isn't blocked while the release runs. The helper may deploy this batch and no other.
    if (rigo) return { error: "The dev thread hands a batch to its release helper." };
    if (batch.status !== "approved")
      return {
        error: `Batch #${batch.number} is ${batch.status}; hand over only an approved one.`,
      };
    if (!batch.release)
      return {
        error: `Cut batch #${batch.number}'s release branch first (items release cut ${batch.number}); the helper deploys from it.`,
      };
    const thread = typeof body.helper === "string" ? body.helper.trim() : "";
    if (!HELPER_THREAD.test(thread))
      return { error: "Name the release helper's chat (--helper <thread id>)." };
    if (thread === who) return { error: "The release helper is another chat than the dev thread." };
    const before = batch.releaseHelper?.thread;
    batch.releaseHelper = { thread, at, by: who };
    log(
      batch,
      at,
      who,
      before && before !== thread ? "handed to a new release helper" : "handed to release helper",
      thread,
    );
    return { state, batch };
  }
  if (op === "release-withdraw") {
    // Either side takes back a batch no deploy has used.
    if (batch.status !== "proposed" && !(batch.status === "approved" && !batch.deploy))
      return { error: `Batch #${batch.number} is ${batch.status}; nothing to withdraw.` };
    batch.status = "withdrawn";
    log(batch, at, who, "withdrawn", text(body.reason));
    // A Deploy press still waiting on this batch can never start: it ends with the batch, so
    // the next approved batch's deploy isn't refused for it.
    endPressesFor(state, batch, { at, who });
    return { state, batch };
  }
  return {
    error:
      "release op is release-propose, release-approve, release-decline, release-snooze, release-cut, release-fix, release-hand, release-withdraw or release-override",
  };
}

/**
 * #89: what stands between Rigo's Deploy press and a batch: the batch it would approve or use (a
 * usable approved one, else the newest proposal), its items that haven't passed, and the
 * unflaggable items (#69) that would ship live with it. Empty lists mean Deploy goes through.
 */
export function deployGate(state, batchId = null) {
  const batches = state?.batches ?? [];
  const named = batchId
    ? batches.find(
        (b) => b.id === batchId || String(b.number) === String(batchId).replace(/^#/, ""),
      )
    : null;
  const batch =
    (named && (named.status === "proposed" || usableBatch(state, named.id) === named)
      ? named
      : null) ??
    (batchId ? null : newestWaiting(state)) ??
    null;
  const byNumber = new Map((state?.items ?? []).map((item) => [item.number, item]));
  const unpassed =
    batch?.status === "proposed" ? batch.items.filter((n) => !itemPassed(byNumber.get(n))) : [];
  const blockers = unflaggedBlockers(state, batch).map((item) => item.number);
  return { batch, unpassed, blockers };
}

/** The bypass on the batch, its log and each bypassed item's History. */
export function recordBypass(state, batch, { at, id, who, by, reason: why, unpassed, carried }) {
  const reason = text(why);
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  batch.bypass = { at, by: who, reason, unpassed, carried };
  batch.reason = reason ?? batch.reason ?? null;
  const named = batch.bypass.unpassed.map((n) => `#${n}`).join(", ");
  log(
    batch,
    at,
    who,
    "deploy anyway",
    `${named} not passed${carried.length ? `; carries unflaggable ${carried.map((n) => `#${n}`).join(", ")}` : ""}${reason ? `: ${reason}` : ""}`,
  );
  // The item's History: a record of the press (via), not feedback that reopens it (#83).
  for (const n of batch.bypass.unpassed) {
    const item = byNumber.get(n);
    if (!item) continue;
    item.comments = [
      ...(item.comments ?? []),
      {
        id: `${id}-bypass-${n}`,
        kind: "note",
        by,
        at,
        text: `Deployed anyway before passing (bypass, batch #${batch.number})${carried.includes(n) ? ", carried live with no flag" : ""}: ${reason ?? "no reason given"}`,
        images: [],
        via: "bypass",
      },
    ];
    item.updatedAt = at;
  }
}

/**
 * Passed items waiting for a release. What the running deploy ships is out of it until that fails,
 * and so is what an open release carries, what Rigo left out, and what passed before the flow was
 * on (`earlier` gives exactly those instead).
 */
export const passedWaiting = (state, { leftOut = false, earlier = false } = {}) => {
  const running = deployNextOn() ? runningDeploy(state) : null;
  const taken = new Set(running ? (namedBatch(state, running.batch)?.items ?? []) : []);
  for (const batch of state.batches ?? [])
    if (["proposed", "approved"].includes(batch.status) && !supersededBy(state, batch))
      for (const n of batch.items ?? []) taken.add(n);
  if (!leftOut) for (const n of leftOutItems(state)) taken.add(n);
  return (state.items ?? [])
    .filter(
      (item) =>
        !taken.has(item.number) &&
        stillPassed(item) &&
        (!(item.deployedAt || item.live) || passedSinceLive(item)) &&
        joinsByItself(state, item) !== earlier,
    )
    .map((item) => item.number);
};

/** A live item passed again after it went live: follow-up work that needs its own release. */
/** The auditor confirming the check it shipped on is not a new pass. */
const passedSinceLive = (item) =>
  passedAt(item, { audit: false }) > (item.deployedAt ?? item.live?.at ?? "");

/** When the item passed: its latest result, agent check or auditor's confirmation. */
export function passedAt(item, { audit = true } = {}) {
  const result = (item?.comments ?? []).findLast((comment) => comment.kind === "result");
  const check = agentPassed(item) ? item.check.at : null;
  return (
    [result?.at, check, audit ? item?.check?.audit?.at : null, item?.answerPass?.at]
      .filter(Boolean)
      .toSorted()
      .at(-1) ?? ""
  );
}

/**
 * Whether a passed item belongs in the rolling release: it passed since the flow was on, was in a
 * release still open then, or was added by hand.
 */
function joinsByItself(state, item) {
  // A check can predate the flow, but it passes items only since a later release.
  if (agentPassed(item)) return true;
  const since = nextReleaseSince();
  if (Date.parse(passedAt(item)) >= since) return true;
  if ((state.nextRelease?.added ?? []).includes(item.number)) return true;
  return (state.batches ?? []).some(
    (batch) =>
      (batch.items ?? []).includes(item.number) &&
      ["withdrawn", "declined"].includes(batch.status) &&
      Date.parse(batch.log?.at(-1)?.at ?? "") >= since,
  );
}

/** What Rigo left out, with every item on the same flag: the flag is what turns the work on. */
export function leftOutItems(state) {
  const out = new Set(state?.nextRelease?.out ?? []);
  const behind = (state?.items ?? []).filter((item) => item.flagged === true && !item.unflaggable);
  const flag = (item) => item.flag?.name ?? item.id;
  const flags = new Set(behind.filter((item) => out.has(item.number)).map(flag));
  return behind.filter((item) => flags.has(flag(item))).map((item) => item.number);
}

/** Passed, checked, and its merge still on the dev branch. */
export const stillPassed = (item) =>
  itemPassed(item) && !item.stashed && !item.reverted && checkPassed(item);

/**
 * Whether the item's latest check passed: its agent check did, the auditor confirmed it, or its newest test
 * card (the last one posted or replaced, not withdrawn: the latest build) has a pass as its latest
 * result, recorded after any edit of that card. Results on older cards never stand in for the newest one,
 * whenever they were recorded.
 */
export function checkPassed(item) {
  if (agentPassed(item)) return true;
  if (item?.check?.audit?.outcome === "confirmed" && !item.check.reopenedAt) return true;
  const comments = item?.comments ?? [];
  const posted = (c) => c.editedAt ?? c.at ?? "";
  const newest = comments
    .filter((c) => c.kind === "test" && !c.withdrawnAt)
    .reduce((last, c) => (!last || posted(c) >= posted(last) ? c : last), null);
  // Rigo's answer that passed or closed it stands until a newer card.
  if (item?.answerPass && (!newest || posted(newest) <= item.answerPass.at)) return true;
  if (!newest) return false;
  const result = comments.findLast((c) => c.kind === "result" && c.testId === newest.id);
  return result?.outcome === "pass" && (!newest.editedAt || result.at >= newest.editedAt);
}

/** Ends each Deploy press (queued ones too) that hasn't started and was for `batch`; logged on the batch. */
function endPressesFor(state, batch, { at, who }) {
  for (const deploy of state.deploys ?? []) {
    if (deploy.status !== "requested" && deploy.status !== "queued") continue;
    if (deploy.requestBatch !== batch.id) continue;
    deploy.status = "cancelled";
    deploy.finishedAt = at;
    deploy.cancelReason = `batch #${batch.number} was withdrawn`;
    log(batch, at, who, `deploy #${deploy.number} press ended`, "its batch was withdrawn");
  }
}

/** Approve a proposal the press is for (#68), once none of its items is unpassed. */
function approveProposal(state, proposed, at) {
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  const unpassed = proposed.items.filter((n) => !itemPassed(byNumber.get(n)));
  if (unpassed.length > 0)
    return {
      error: `Batch #${proposed.number} carries ${unpassed.map((n) => `#${n}`).join(", ")}, which hasn't passed. Approve or decline it on Deploys.`,
    };
  proposed.status = "approved";
  proposed.decidedAt = at;
  proposed.decidedBy = "rigo";
  log(proposed, at, "rigo", "approved", "Deploy pressed");
  return { batch: proposed, fromProposal: true };
}

/**
 * Rigo pressed Deploy on a release made before the rolling one: it approves that proposal, or uses
 * that approved release as is. Stale approved batches (their items went out later) close first.
 */
export function approveForDeploy(state, { at, batch: batchId }) {
  supersedeStale(state, { at, who: "rigo" });
  const target = namedBatch(state, batchId);
  if (!target) return { error: `No release batch ${batchId} in this chat.` };
  if (target.status === "approved") {
    if (usableBatch(state, target.id, { fresh: true }) !== target)
      return {
        error: `Batch #${target.number} is already bound to a deploy; reload Deploys and press again.`,
      };
    const blockers = unflaggedBlockers(state, target);
    if (blockers.length) return { error: blockerError(blockers) };
    return { batch: target, reused: true };
  }
  const blockers = unflaggedBlockers(state, null);
  if (blockers.length) return { error: blockerError(blockers) };
  if (target.status === "proposed") return approveProposal(state, target, at);
  return {
    error: `Batch #${target.number} is ${target.status}, so there's nothing to deploy from it. Reload Deploys and press again.`,
  };
}

/**
 * Whether an unflagged item is outside the batch's release commit. The hub has
 * no git: the desk sends `mergeChecks`. Outside only when the check is for this commit and covers
 * every merge recorded on the item; anything else can't be told, so it still blocks.
 */
export function releaseVerdict(item, batch, mergeChecks) {
  const commit = batch?.release?.commit;
  if (!commit) return { outside: false, why: "the batch has no release commit recorded yet" };
  const shas = (item.merges ?? []).map((entry) => entry.sha).filter(Boolean);
  if (shas.length === 0)
    return {
      outside: false,
      why: "no merge commit is recorded on it, so the hub can't tell whether the release holds it",
    };
  const check = (Array.isArray(mergeChecks) ? mergeChecks : []).find((entry) =>
    sameBuild(entry?.commit, commit),
  );
  const seen = (Array.isArray(check?.items) ? check.items : []).find(
    (entry) => Number(entry?.item) === item.number,
  );
  const at = `release commit ${commit.slice(0, 10)}`;
  if (!seen) return { outside: false, why: `its merge wasn't checked against ${at}` };
  const covered = (sha) =>
    (Array.isArray(seen.shas) ? seen.shas : []).some((s) => sameBuild(s, sha));
  if (!shas.every(covered))
    return { outside: false, why: `a merge recorded on it wasn't checked against ${at}` };
  if (seen.verdict === "outside") return { outside: true, why: null };
  if (seen.verdict === "inside")
    return {
      outside: false,
      inside: true,
      live: seen.live === true,
      why: `its merge is in ${at}`,
    };
  return {
    outside: false,
    why: `the check couldn't tell whether ${at} holds its merge${text(seen.why) ? ` (${text(seen.why)})` : ""}`,
  };
}

/** deploy-start: the batch it runs under, or why it can't start. */
export function bindBatch(state, deploy, batchId, { at, who, mergeChecks = [] } = {}) {
  const batch = usableBatch(state, batchId);
  // An unflaggable item that merged after the approval still holds the deploy back, unless Rigo's
  // Deploy anyway named it for this batch (#89).
  let blockers = unflaggedBlockers(state, batch);
  // Only those the batch's release commit holds, or can't be told apart; one merged after the cut
  // isn't in this release.
  if (batch && blockers.length) {
    const held = blockers
      .map((item) => ({ item, verdict: releaseVerdict(item, batch, mergeChecks) }))
      .filter(({ verdict }) => !verdict.outside);
    if (held.length)
      return {
        error: `${held.map(({ item, verdict }) => `#${item.number} ${item.title} (${verdict.why})`).join("; ")}: can't sit behind a flag and hasn't passed, so it would ship live with batch #${batch.number}. It blocks the deploy until it passes, or its merge is reverted from the dev branch (then: items flag <n> reverted <revert commit sha>).`,
      };
    blockers = [];
  }
  if (blockers.length) return { error: blockerError(blockers) };
  // Passed work with no flag that his press didn't list: the cut refuses it, and so does the hub.
  if (batch) {
    const earlier = new Set(passedWaiting(state, { earlier: true }));
    const unseen = propositionRiders(state.items, batch.items)
      .filter((item) => !(batch.bypass?.carried ?? []).includes(item.number))
      .map((item) => ({ item, verdict: releaseVerdict(item, batch, mergeChecks) }))
      // Passed before this flow: most are live with no record, so only git's proof stops it.
      .filter(({ item, verdict }) =>
        earlier.has(item.number) ? verdict.inside && !verdict.live : !verdict.outside,
      );
    if (unseen.length)
      return {
        error: `${unseen.map(({ item, verdict }) => `#${item.number} ${item.title} (${verdict.why})`).join("; ")}: has no release flag and isn't in batch #${batch.number}, so it would ship live without Rigo seeing it. Start from a checkout of the repo with the current desk tool, so git can show its merge is outside the release; if it is inside, Undo, then add it (items release add <n>) or record it live (items flag <n> live <build>).`,
      };
  }
  if (!batch)
    return {
      error: batchId
        ? `Batch ${batchId} isn't approved and unused. Propose one (items release propose) and wait for Rigo's approval.`
        : 'No approved release batch: propose one (items release propose --items <n,n> "<summary>") and wait for Rigo to approve it on Deploys.',
    };
  batch.deploy = deploy.id;
  deploy.batch = batch.id;
  log(batch, at, who, `deploy #${deploy.number} started`);
  return { batch };
}

/** deploy-done / failed / rollback: done uses the batch up; a failure hands it back for a retry. */
export function finishBatch(state, deploy, { at, who, done }) {
  const batch = (state.batches ?? []).find((entry) => entry.id === deploy.batch);
  if (!batch) return;
  if (done) {
    batch.status = "used";
    batch.usedAt = at;
    log(batch, at, who, `deploy #${deploy.number} done`);
    // an older approved batch whose items all just went out is closed, not left waiting.
    supersedeStale(state, { at, who });
  } else {
    // A rolling release ends with its failure: its items are in Next again, for a new press.
    if (batch.rolling) batch.status = "withdrawn";
    else batch.deploy = null;
    log(batch, at, who, `deploy #${deploy.number} failed`);
  }
}

/**
 * The script gate (deploy-hub.sh, build-server.sh, update-machines.sh): whether batch `batchId`
 * may release now. Approved and either unused with no deploy running, or bound to the running one.
 */
export function batchClearance(workItems, batchId) {
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const batch = (state?.batches ?? []).find((entry) => entry.id === batchId);
    if (!batch) continue;
    const running = runningDeploy(state);
    const ok = mayReleaseNow(state, batch);
    return {
      ok,
      threadId,
      batch: {
        id: batch.id,
        number: batch.number,
        status: batch.status,
        ...(batch.override ? { override: true } : {}),
        ...(batch.bypass ? { bypass: batch.bypass } : {}),
        items: batch.items,
        summary: batch.summary,
        ...(batch.release ? { release: batch.release } : {}),
      },
      ...(ok
        ? {}
        : {
            error:
              batch.status === "approved" && running
                ? `Deploy #${running.number} is still running; batch #${batch.number} waits until it ends.`
                : `Batch #${batch.number} is ${batch.status === "approved" ? "bound to a deploy that isn't running" : batch.status}.`,
          }),
    };
  }
  return { ok: false, error: `No release batch ${batchId}.` };
}

/** #84: the approved batch of this chat its dev thread handed to release helper `actor`, or null. */
export function handedBatch(state, actor) {
  if (!actor) return null;
  return (
    (state?.batches ?? []).findLast(
      (batch) => batch.status === "approved" && batch.releaseHelper?.thread === actor,
    ) ?? null
  );
}

/**
 * #84: for the release guard, the batches across every chat handed to release helper `thread`:
 * each with its dev thread, release branch and whether it may release now (approved and either
 * unused with no deploy running, or bound to the running one).
 */
export function releaseHandoffs(workItems, thread) {
  const out = [];
  if (!thread) return out;
  for (const [devThread, state] of Object.entries(workItems ?? {})) {
    for (const batch of state?.batches ?? []) {
      if (batch.releaseHelper?.thread !== thread) continue;
      out.push({
        devThread,
        id: batch.id,
        number: batch.number,
        status: batch.status,
        release: batch.release ?? null,
        usable: mayReleaseNow(state, batch),
      });
    }
  }
  return out;
}
