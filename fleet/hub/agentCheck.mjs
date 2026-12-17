// How a plumbing item passes: on its dev thread's recorded check. The auditor looks afterwards and
// can send it back. Flag 2454a4876a08 (set once at the hub's start) decides only whether a check
// passes an item; one that passed stays passed, and stays on the auditor's list, with it off. Pure.

let checksPass = false;
/** The hub's flag, from hubFlags. */
export function setAgentChecksPass(on) {
  checksPass = on === true;
}
export const agentChecksPass = () => checksPass;

/** The recorded check of a plumbing item that the auditor hasn't ruled on and Rigo hasn't reopened. */
export const standingCheck = (item) =>
  item?.kind === "plumbing" && item.check && !item.check.audit && !item.check.reopenedAt
    ? item.check
    : null;

/** Passed by its dev thread's check, with the auditor still to look at it. */
export const agentPassed = (item) =>
  item?.status === "done" &&
  !item.wontDo &&
  item.passed?.by === "agent-checked" &&
  standingCheck(item) !== null;

/** On the auditor's list: a check without a verdict, on an open item or one that check passed. */
export const awaitsAuditor = (item) =>
  standingCheck(item) !== null && (item.status !== "done" || agentPassed(item));

/** The auditor sent the item back after `batch` was cut with it: that release still ships it. */
export const disputedAfterCut = (batch, item) =>
  Boolean(batch?.release) &&
  (batch.items ?? []).includes(item?.number) &&
  item.check?.audit?.outcome === "disputed" &&
  item.check.audit.at > batch.release.at &&
  !item.reverted &&
  !item.stashed;
