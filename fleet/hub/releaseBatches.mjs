// Release batches (#65, #68): the dev thread proposes, Rigo approves (pressing Deploy approves the
// proposal), `deploy-start` binds an approved unused one and `deploy-done` uses it up. A batch is
// the dev thread's own; a helper can't propose or deploy one. Each step logs who and when.

const MAX_BATCHES = 30;
const MAX_LOG = 20;
const MAX_ITEMS = 40;
const MAX_TEXT = 500;

const text = (value) =>
  typeof value === "string" ? value.trim().slice(0, MAX_TEXT) || null : null;

/** Passed: Done by Rigo's checks, not closed as "Won't do". */
export const itemPassed = (item) => item?.status === "done" && !item.wontDo;

const log = (batch, at, by, what, note) => {
  batch.log = [...(batch.log ?? []), { at, by, what, ...(note ? { note } : {}) }].slice(-MAX_LOG);
};

/** The approved batch that no deploy has used yet (one bound to an open deploy is in use). */
export function usableBatch(state, batchId) {
  const batches = state?.batches ?? [];
  const open = (state?.deploys ?? []).find(
    (deploy) => deploy.status === "requested" || deploy.status === "running",
  );
  return (
    batches.findLast(
      (batch) =>
        batch.status === "approved" &&
        (batchId ? batch.id === batchId || String(batch.number) === String(batchId) : true) &&
        (!batch.deploy || batch.deploy === open?.id),
    ) ?? null
  );
}

function newBatch(state, { at, id, by, items, summary }) {
  const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
  const batch = {
    id,
    number: (state.batches?.at(-1)?.number ?? 0) + 1,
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
export function changeBatches(state, body, { at, id, who, rigo, helper = false }) {
  state.batches ??= [];
  const op = body.op;
  if (helper && op !== "release-withdraw")
    return { error: "A helper never proposes or deploys a release batch; the dev thread does." };
  if (op === "release-override") {
    // #68: Rigo's logged way past the proposal step (the dev thread can't propose, the hub was
    // down). Taken only from the hub's own page, like an approval.
    if (!rigo) return { error: "Only Rigo overrides." };
    const reason = text(body.reason);
    if (!reason) return { error: "Say why you're overriding the batch step." };
    const byNumber = new Map((state.items ?? []).map((item) => [item.number, item]));
    const items = (Array.isArray(body.items) ? body.items : passedWaiting(state))
      .map((n) => Number(String(n).replace(/^#/, "")))
      .filter((n) => byNumber.has(n));
    const batch = newBatch(state, { at, id, by: who, items, summary: `Override: ${reason}` });
    batch.status = "approved";
    batch.override = true;
    batch.decidedAt = at;
    batch.decidedBy = who;
    batch.reason = reason;
    log(batch, at, who, "override", reason);
    return { state, batch };
  }
  if (op === "release-propose") {
    if (rigo) return { error: "The dev thread proposes a batch; Rigo approves it." };
    const items = [
      ...new Set(
        (Array.isArray(body.items) ? body.items : [])
          .map((n) => Number(String(n).replace(/^#/, "")))
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    ].slice(0, MAX_ITEMS);
    const known = new Set((state.items ?? []).map((item) => item.number));
    const unknown = items.filter((n) => !known.has(n));
    if (unknown.length)
      return { error: `No work item ${unknown.map((n) => `#${n}`).join(", ")} in this chat.` };
    const summary = text(body.summary);
    if (!summary) return { error: "Say in one line what the batch carries." };
    if (items.length === 0) return { error: "Name the items the batch carries (--items 61,62)." };
    // A new proposal replaces one still waiting for Rigo.
    for (const old of state.batches.filter((batch) => batch.status === "proposed")) {
      old.status = "withdrawn";
      log(old, at, who, "replaced");
    }
    return { state, batch: newBatch(state, { at, id, by: who, items, summary }) };
  }
  const batch = state.batches.find(
    (entry) => entry.id === body.batch || String(entry.number) === String(body.batch),
  );
  if (!batch) return { error: `No release batch ${body.batch ?? ""} in this chat.` };
  if (op === "release-approve" || op === "release-decline") {
    if (!rigo) return { error: "Only Rigo approves or declines a release batch." };
    if (batch.status !== "proposed") return { error: `Batch #${batch.number} is ${batch.status}.` };
    batch.status = op === "release-approve" ? "approved" : "declined";
    batch.decidedAt = at;
    batch.decidedBy = who;
    batch.reason = text(body.reason);
    log(batch, at, who, batch.status, batch.reason);
    return { state, batch };
  }
  if (op === "release-withdraw") {
    // Either side takes back a batch no deploy has used.
    if (batch.status !== "proposed" && !(batch.status === "approved" && !batch.deploy))
      return { error: `Batch #${batch.number} is ${batch.status}; nothing to withdraw.` };
    batch.status = "withdrawn";
    log(batch, at, who, "withdrawn", text(body.reason));
    return { state, batch };
  }
  return {
    error:
      "release op is release-propose, release-approve, release-decline, release-withdraw or release-override",
  };
}

/** Passed items no deploy has shipped yet: what a batch may carry. */
export const passedWaiting = (state) =>
  (state.items ?? [])
    .filter((item) => itemPassed(item) && !item.deployedAt && !item.stashed)
    .map((item) => item.number);

/**
 * #68, G6: Rigo pressed Deploy, his one tap. It approves the batch the dev thread proposed and
 * nothing else; an approved unused batch is used as is; with neither, it makes a batch of the
 * passed items only. Refused when the proposal carries an item that hasn't passed, or nothing
 * has passed.
 */
export function approveForDeploy(state, { at, id }) {
  state.batches ??= [];
  const ready = usableBatch(state);
  if (ready) return { batch: ready, reused: true };
  const proposed = state.batches.findLast((batch) => batch.status === "proposed");
  if (proposed) {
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
  const items = passedWaiting(state);
  if (items.length === 0)
    return { error: "Nothing has passed your checks yet, so there's nothing to deploy." };
  const batch = newBatch(state, { at, id, by: "rigo", items, summary: "Rigo pressed Deploy" });
  batch.status = "approved";
  batch.decidedAt = at;
  batch.decidedBy = "rigo";
  log(batch, at, "rigo", "approved");
  return { batch };
}

/** deploy-start: the batch it runs under, or why it can't start. */
export function bindBatch(state, deploy, batchId, { at, who }) {
  const batch = usableBatch(state, batchId);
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
  } else {
    batch.deploy = null;
    log(batch, at, who, `deploy #${deploy.number} failed`);
  }
}

/**
 * The script gate (deploy-hub.sh, build-server.sh, update-machines.sh): whether batch `batchId`
 * may release now. Approved and either unused, or bound to the deploy that's running.
 */
export function batchClearance(workItems, batchId) {
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const batch = (state?.batches ?? []).find((entry) => entry.id === batchId);
    if (!batch) continue;
    const running = (state.deploys ?? []).find((deploy) => deploy.status === "running");
    const ok = batch.status === "approved" && (!batch.deploy || batch.deploy === running?.id);
    return {
      ok,
      threadId,
      batch: {
        id: batch.id,
        number: batch.number,
        status: batch.status,
        ...(batch.override ? { override: true } : {}),
        items: batch.items,
        summary: batch.summary,
      },
      ...(ok
        ? {}
        : {
            error: `Batch #${batch.number} is ${batch.status === "approved" ? "bound to a deploy that isn't running" : batch.status}.`,
          }),
    };
  }
  return { ok: false, error: `No release batch ${batchId}.` };
}
