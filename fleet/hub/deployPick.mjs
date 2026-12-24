// A Deploy press deploys the batch it names (else the newest waiting one, never an older one), and
// an approved batch whose items all went out in a later batch closes as "superseded".

/** The later used batch that carried every one of `batch`'s items, or null. */
export function supersededBy(state, batch) {
  if (batch?.status !== "approved" || batch.deploy || !(batch.items ?? []).length) return null;
  const later = (state?.batches ?? []).filter(
    (entry) => entry.status === "used" && entry.number > batch.number,
  );
  const shipped = new Set(later.flatMap((entry) => entry.items ?? []));
  if (!batch.items.every((n) => shipped.has(n))) return null;
  return later.findLast((entry) => (entry.items ?? []).some((n) => batch.items.includes(n)));
}

/** Close every approved, unbound batch whose items all went out in a later batch. */
export function supersedeStale(state, { at, who }) {
  const closed = [];
  for (const batch of state?.batches ?? []) {
    const by = supersededBy(state, batch);
    if (!by) continue;
    batch.status = "superseded";
    batch.supersededBy = by.id;
    batch.log = [
      ...(batch.log ?? []),
      { at, by: who, what: "superseded", note: `its items went out in batch #${by.number}` },
    ].slice(-20);
    closed.push(batch);
  }
  return closed;
}

/** The batch a press or deploy names, by id, number or "#number". */
export function namedBatch(state, batchId) {
  if (batchId === undefined || batchId === null || batchId === "") return null;
  const key = String(batchId).replace(/^#/, "");
  return (state?.batches ?? []).find((b) => b.id === key || String(b.number) === key) ?? null;
}

// With flag 7d8fb1a9be75 (set once at the hub's start): a Deploy press while a deploy runs queues,
// the running batch's items no longer count as waiting, and done may leave machine installs open.
let deployNext = false;
/** The hub's flag, from hubFlags. */
export function setDeployNext(on) {
  deployNext = on === true;
}
export const deployNextOn = () => deployNext;

// Flag 05fa133b63c7, set once at the hub's start: a release Rigo would see nothing in ships
// without his press.
let autoRelease = false;
/** The hub's flag, from hubFlags. */
export function setAutoRelease(on) {
  autoRelease = on === true;
}
export const autoReleaseOn = () => autoRelease;

// One rolling Next release, shipped by one press under one number.
let rollingSince = Infinity;
/**
 * When this hub first ran the rolling release; without one, nothing already passed joins a release
 * by itself.
 */
export function setRollingSince(since) {
  const at = Date.parse(since ?? "");
  rollingSince = Number.isFinite(at) ? at : Infinity;
}
export const nextReleaseSince = () => rollingSince;

/** One above every batch and deploy number so far, so a new release never reuses an old one. */
export const nextNumber = (state) =>
  Math.max(
    0,
    ...[...(state?.batches ?? []), ...(state?.deploys ?? [])].map((entry) => entry.number ?? 0),
  ) + 1;

/** The release number of a deploy: its batch's; null for one from before batches. */
export const releaseOfDeploy = (state, deploy) =>
  namedBatch(state, deploy.batch ?? deploy.requestBatch)?.number ?? null;

export const runningDeploy = (state) =>
  (state?.deploys ?? []).find((deploy) => deploy.status === "running") ?? null;
/** The press waiting for the running deploy to end, if any (one at most). */
export const queuedDeploy = (state) =>
  (state?.deploys ?? []).find((deploy) => deploy.status === "queued") ?? null;

/**
 * Two releases never run at once: an approved batch may release while it is bound to the running
 * deploy, or unused with none running.
 */
export const mayReleaseNow = (state, batch) => {
  const running = runningDeploy(state);
  return batch.status === "approved" && (running ? batch.deploy === running.id : !batch.deploy);
};

/**
 * The running deploy `ended`: the queued press becomes the deploy asked for, so the dev thread is
 * woken to ship exactly that batch. One whose batch is gone by now ends instead.
 */
export function startQueued(state, ended, { at }) {
  const next = queuedDeploy(state);
  if (!next) return null;
  const batch = namedBatch(state, next.requestBatch);
  // What failed had no flag: cut now, this release would carry it unlisted.
  const left =
    batch?.rolling && ended.status === "failed"
      ? (namedBatch(state, ended.batch)?.items ?? []).filter((n) => {
          const item = (state.items ?? []).find((entry) => entry.number === n);
          return (
            item &&
            (item.flagged !== true || item.unflaggable) &&
            !batch.items.includes(n) &&
            !item.deployedAt &&
            !item.reverted
          );
        })
      : [];
  if (batch?.status !== "approved" || batch.deploy || left.length) {
    next.status = "cancelled";
    next.finishedAt = at;
    next.cancelReason = left.length
      ? `${left.map((n) => `#${n}`).join(", ")} from the failed release has no flag and would ship with it`
      : `batch #${batch?.number ?? "?"} is ${batch?.status ?? "gone"}`;
    if (left.length) batch.status = "withdrawn";
    return null;
  }
  next.status = "requested";
  next.toldAt = null;
  next.after = { number: ended.number, status: ended.status };
  next.version = state.version;
  return next;
}

const MAX_FOLLOW_UPS = 20;
const machineKey = (name) =>
  String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.local$/, "");

/**
 * The machines `items deploy done --later` names: their T3 app installs after the release is done,
 * once their chat is idle. `known` is the machines the hub hears from; another name is refused.
 */
export function followUpsFrom(raw, known = []) {
  const names = (Array.isArray(raw) ? raw : []).map((name) => String(name).trim()).filter(Boolean);
  if (names.length === 0) return { followUps: [] };
  if (!deployNextOn())
    return {
      error:
        "This hub doesn't take --later yet: record the deploy done once every machine has installed.",
    };
  const followUps = [];
  for (const name of names.slice(0, MAX_FOLLOW_UPS)) {
    const machine = known.find((entry) => machineKey(entry) === machineKey(name));
    if (!machine)
      return { error: `No machine ${name}; the hub hears from ${known.join(", ") || "none"}.` };
    if (!followUps.some((entry) => entry.machine === machine))
      followUps.push({ machine, installedAt: null });
  }
  return { followUps };
}

const openFollowUps = (deploy) =>
  deploy.status === "done" ? (deploy.followUps ?? []).filter((entry) => !entry.installedAt) : [];

/** Whether a chat's finished deploy still waits for `machine`'s install. */
export const waitsForInstall = (workItems, machine) =>
  Object.values(workItems ?? {}).some((state) =>
    (state?.deploys ?? []).some((deploy) =>
      openFollowUps(deploy).some((entry) => entry.machine === machine),
    ),
  );

/** `machine` runs the released app now: its waiting follow-up lines read "installed". */
export function markInstalled(workItems, machine, at) {
  for (const state of Object.values(workItems ?? {})) {
    let changed = false;
    for (const deploy of state?.deploys ?? [])
      for (const entry of openFollowUps(deploy)) {
        if (entry.machine !== machine) continue;
        entry.installedAt = at;
        changed = true;
      }
    if (changed) state.version = (state.version ?? 0) + 1;
  }
}

/**
 * The install gate after a deploy is done: its batch is used up, but the machines its deploy still
 * waits for may install under it (Rigo approved that release); no other machine, nobody else.
 */
export function followUpInstallOk(workItems, { batchId, machines, sender }) {
  if (!deployNextOn() || !sender || machines.length === 0) return false;
  for (const [threadId, state] of Object.entries(workItems ?? {})) {
    const batch = (state?.batches ?? []).find((entry) => entry.id === batchId);
    if (!batch) continue;
    if (batch.status !== "used" || runningDeploy(state)) return false;
    if (sender !== threadId && sender !== batch.releaseHelper?.thread) return false;
    const deploy = (state.deploys ?? []).find((entry) => entry.id === batch.deploy);
    const open = deploy ? openFollowUps(deploy).map((entry) => entry.machine) : [];
    return machines.every((machine) => open.includes(machine));
  }
  return false;
}
