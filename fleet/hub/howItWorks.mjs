// How it works (#66): per chat, what the system itself says — its mode and the words that mode
// sends the agent, each helper chat and whether its thread is actually running (from the
// machines' own thread reports, never from what an agent said), each helper's last check-in, the
// release batches and deploys, and the merges. So Rigo can verify a chat without asking it. Pure.

import { releaseOfDeploy } from "./deployPick.mjs";
import { needsYou, working } from "./chatSummary.mjs";

const OFFLINE_MS = 5 * 60_000;
// A helper whose last check-in is older than this, and whose thread isn't running, has stopped.
export const QUIET_MS = 20 * 60_000;
const HELPER_STAGES = new Set(["helper", "building"]);
const SHA = /\b[0-9a-f]{7,40}\b/;
const MAX_MERGES = 30;
const MAX_DEPLOYS = 10;
const MAX_BATCHES = 10;

const ms = (value) => {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
};

/** Thread id → { thread, machine, environmentId, reportAt, online } across the machines' reports. */
export function threadIndex(reports, nowMs) {
  const index = new Map();
  for (const report of reports ?? []) {
    const online = nowMs - (ms(report?.at) ?? 0) <= OFFLINE_MS;
    for (const thread of Array.isArray(report?.threads) ? report.threads : []) {
      if (!thread || typeof thread.id !== "string") continue;
      const seen = index.get(thread.id);
      // The same chat reported twice (a mirror, a moved machine): the fresher report wins.
      if (seen && (ms(seen.reportAt) ?? 0) >= (ms(report.at) ?? 0)) continue;
      index.set(thread.id, {
        thread,
        machine: report.machine ?? report.environmentId ?? null,
        environmentId: report.environmentId ?? null,
        reportAt: report.at ?? null,
        online,
      });
    }
  }
  return index;
}

/**
 * A chat's run as its machine last reported it: running, needs-you, idle, error, closed, offline
 * (its machine stopped reporting) or unreported (no machine has it).
 */
export function runState(place) {
  if (!place) return { state: "unreported", since: null, machine: null };
  const { thread, machine, online, reportAt } = place;
  const base = { machine, reportAt };
  if (thread.archivedAt || thread.deletedAt)
    return { ...base, state: "closed", since: thread.archivedAt ?? thread.deletedAt };
  if (!online)
    return {
      ...base,
      state: "offline",
      since: reportAt,
      lastKnown: working(thread) ? "running" : "idle",
    };
  if (needsYou(thread)) return { ...base, state: "needs-you", since: thread.updatedAt ?? null };
  if (working(thread))
    return {
      ...base,
      state: "running",
      since: thread.activityRunStartedAt ?? thread.latestRunStartedAt ?? null,
    };
  if (thread.status === "error" || thread.lastError)
    return {
      ...base,
      state: "error",
      since: thread.latestRunCompletedAt ?? thread.updatedAt ?? null,
      error: typeof thread.lastError === "string" ? thread.lastError.slice(0, 300) : null,
    };
  return { ...base, state: "idle", since: thread.latestRunCompletedAt ?? thread.updatedAt ?? null };
}

/** Who wrote an activity line: the stamped chat, else the agent's actor. */
const actorOf = (entry) => entry?.stamp?.chat ?? entry?.actor ?? null;
const agentLine = (entry) => (entry?.stamp ? entry.stamp.actor === "agent" : entry?.by === "agent");

/**
 * The helpers of chat `threadId`: its child threads on the machines (delegated tasks, subagent
 * chats), chats whose desk role names it as parent, and any other chat that checked in on its
 * items. Each with its live run, its items and its last check-in.
 */
export function helpersOf({ threadId, state, work, threads }) {
  const helpers = new Map();
  const add = (id, source) => {
    if (!id || id === threadId) return null;
    const helper = helpers.get(id) ?? { threadId: id, sources: [], items: new Map(), last: null };
    if (!helper.sources.includes(source)) helper.sources.push(source);
    helpers.set(id, helper);
    return helper;
  };
  for (const [id, place] of threads) {
    const thread = place.thread;
    const parent = thread.lineage?.parentThreadId ?? thread.delegatedFrom?.threadId ?? null;
    if (parent !== threadId) continue;
    // Forks are copies of the chat, not helpers working for it.
    if (thread.lineage?.relationshipToParent === "fork" && !thread.delegatedFrom) continue;
    add(id, thread.delegatedFrom ? "delegated" : "child chat");
  }
  for (const [id, entry] of Object.entries(work ?? {}))
    if (entry?.role === "helper" && entry.parent === threadId) add(id, "desk role");
  const titles = new Map((state?.items ?? []).map((item) => [item.number, item.title]));
  for (const entry of state?.activity ?? []) {
    if (!agentLine(entry)) continue;
    const actor = actorOf(entry);
    if (!actor || actor === threadId) continue;
    const helper = add(actor, "checked in");
    if (!helper) continue;
    const line = { at: entry.at, item: entry.item ?? null, what: entry.what ?? "" };
    if (!helper.last || line.at >= helper.last.at) helper.last = line;
    if (line.item !== null) {
      const seen = helper.items.get(line.item);
      if (!seen || line.at >= seen.at)
        helper.items.set(line.item, { ...line, title: titles.get(line.item) ?? null });
    }
  }
  return [...helpers.values()].map((helper) => {
    const place = threads.get(helper.threadId) ?? null;
    return {
      threadId: helper.threadId,
      title: place?.thread.title ?? null,
      environmentId: place?.environmentId ?? null,
      sources: helper.sources,
      run: runState(place),
      lastCheckIn: helper.last,
      items: [...helper.items.values()].toSorted((a, b) => (a.at < b.at ? 1 : -1)),
    };
  });
}

/**
 * Where the record and the machines disagree: an item marked as a helper's while no helper chat
 * runs, or a helper that went quiet and isn't running. These are the auditor's finding, shown.
 */
export function mismatches({ state, helpers, nowMs, threadId = null }) {
  const found = [];
  const running = helpers.filter((helper) => helper.run.state === "running");
  // Who posted each item's latest progress: the chat itself building an item isn't a helper's.
  const progressBy = new Map();
  for (const entry of state?.activity ?? [])
    if (entry.op === "progress" && entry.item !== null && agentLine(entry))
      progressBy.set(entry.item, actorOf(entry));
  for (const item of state?.items ?? []) {
    if (item.status !== "agent" || item.stashed || !HELPER_STAGES.has(item.progress?.stage))
      continue;
    // "helper" is the hand-off itself; "building" counts only when a helper chat said it.
    const by = progressBy.get(item.number) ?? null;
    if (item.progress.stage === "building" && (!by || by === threadId)) continue;
    const onIt = helpers.filter((helper) => helper.items.some((line) => line.item === item.number));
    const live = onIt.filter((helper) => helper.run.state === "running");
    if (live.length > 0) continue;
    if (onIt.length === 0 && running.length > 0) continue;
    found.push({
      item: item.number,
      title: item.title,
      text:
        onIt.length > 0
          ? `Marked "${item.progress.stage}", but the helper that checked in on it isn't running.`
          : `Marked "${item.progress.stage}", but no helper chat of this chat is running.`,
    });
  }
  for (const helper of helpers) {
    const last = ms(helper.lastCheckIn?.at);
    if (last === null || helper.run.state === "running" || helper.run.state === "needs-you")
      continue;
    if (nowMs - last < QUIET_MS) continue;
    const open = helper.items.filter((line) => {
      const item = (state?.items ?? []).find((entry) => entry.number === line.item);
      return item && item.status === "agent" && HELPER_STAGES.has(item.progress?.stage);
    });
    if (open.length === 0) continue;
    found.push({
      helper: helper.threadId,
      text: `A helper stopped (${helper.run.state}) with ${open.map((line) => `#${line.item}`).join(", ")} still open.`,
    });
  }
  return found;
}

/** The merges on this chat's items, newest first: progress "merged" lines and their sha. */
export function mergesOf(state, threadId) {
  const titles = new Map((state?.items ?? []).map((item) => [item.number, item.title]));
  const seen = new Set();
  return (state?.activity ?? [])
    .filter(
      (entry) =>
        (entry.op === "progress" && /^merged\b/.test(entry.what ?? "")) ||
        // Helpers also report a merge as a note: "Merged into the dev branch at <sha>: …".
        (entry.op === "comment" &&
          /^note: merged\b/i.test(entry.what ?? "") &&
          SHA.test(entry.what)),
    )
    .filter((entry) => {
      const key = `${entry.item}|${SHA.exec(entry.what ?? "")?.[0] ?? entry.at}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((entry) => {
      const actor = actorOf(entry);
      return {
        at: entry.at,
        item: entry.item ?? null,
        title: entry.item === null ? null : (titles.get(entry.item) ?? null),
        sha: SHA.exec(entry.what ?? "")?.[0] ?? null,
        what: entry.what,
        by: actor && actor !== threadId ? "helper" : "dev",
        actor,
      };
    })
    .toReversed()
    .slice(0, MAX_MERGES);
}

/** Release batches and deploys, newest first, trimmed to what the page shows. */
export function releasesOf(state) {
  const batches = (state?.batches ?? [])
    .map((batch) => ({
      number: batch.number,
      status: batch.status,
      summary: batch.summary ?? null,
      items: batch.items ?? [],
      notPassed: batch.notPassed ?? [],
      proposedAt: batch.proposedAt ?? null,
      decidedAt: batch.decidedAt ?? null,
      decidedBy: batch.decidedBy ?? null,
      usedAt: batch.usedAt ?? null,
    }))
    .toReversed()
    .slice(0, MAX_BATCHES);
  const deploys = (state?.deploys ?? [])
    .map((deploy) => ({
      number: releaseOfDeploy(state, deploy) ?? deploy.number,
      status: deploy.status,
      urgency: deploy.urgency ?? null,
      items: deploy.items ?? [],
      requestedAt: deploy.requestedAt ?? null,
      requestedBy: deploy.requestedBy ?? null,
      startedAt: deploy.startedAt ?? null,
      finishedAt: deploy.finishedAt ?? null,
      summary: deploy.summary ?? null,
      ...(deploy.followUps?.length ? { followUps: deploy.followUps } : {}),
      lastStep: deploy.steps?.at(-1)?.text ?? null,
      prs: deploy.prs ?? [],
    }))
    .toReversed()
    .slice(0, MAX_DEPLOYS);
  // A page opened before the hub updated still reads oneNumber.
  return { batches, deploys, oneNumber: true };
}

/** GET /fleet/how-it-works?chat=<id>: the whole page for one chat. */
export function howItWorks({
  threadId,
  state,
  work,
  reports,
  nowMs,
  modeAsk,
  modeOf,
  roleNames = {},
}) {
  const threads = threadIndex(reports, nowMs);
  const place = threads.get(threadId) ?? null;
  const mode = modeOf(state?.mode, work?.[threadId]?.role ?? null);
  const helpers = helpersOf({ threadId, state, work, threads }).toSorted((a, b) => {
    const order = { running: 0, "needs-you": 1, error: 2, idle: 3, offline: 4, closed: 5 };
    const rank = (helper) => order[helper.run.state] ?? 6;
    return rank(a) - rank(b) || ((b.lastCheckIn?.at ?? "") > (a.lastCheckIn?.at ?? "") ? 1 : -1);
  });
  const role = work?.[threadId]?.role ?? null;
  return {
    at: new Date(nowMs).toISOString(),
    chat: {
      threadId,
      title: place?.thread.title ?? null,
      environmentId: place?.environmentId ?? null,
      run: runState(place),
      role,
      roleName: roleNames[role] ?? role,
      app: work?.[threadId]?.app ?? null,
    },
    mode,
    rules: {
      mode: modeAsk[mode] ?? null,
      // The wake the hub sends ends with these words; the dev-desk skill carries the rest.
      followUp:
        "Read the list with `node ~/.claude/skills/dev-desk/desk.mjs items show`, then follow the Work Items loop in the dev-desk skill.",
    },
    helpers,
    mismatches: mismatches({ state, helpers, nowMs, threadId }),
    merges: mergesOf(state, threadId),
    ...releasesOf(state),
    items: (state?.items ?? [])
      .filter((item) => item.status !== "done" && !item.stashed)
      .map((item) => ({
        number: item.number,
        title: item.title,
        status: item.status,
        stage: item.progress?.stage ?? null,
        progressAt: item.progress?.at ?? null,
      })),
  };
}

/** GET /fleet/how-it-works: every chat with Work Items, with its mode and running helpers. */
export function howItWorksIndex({ workItems, work, reports, nowMs, modeOf }) {
  const threads = threadIndex(reports, nowMs);
  return Object.entries(workItems ?? {})
    .filter(([, state]) => (state?.items ?? []).some((item) => item.status !== "done"))
    .map(([threadId, state]) => {
      const place = threads.get(threadId) ?? null;
      const helpers = helpersOf({ threadId, state, work, threads });
      const last = (state.activity ?? []).at(-1)?.at ?? null;
      return {
        threadId,
        title: place?.thread.title ?? null,
        environmentId: place?.environmentId ?? null,
        run: runState(place),
        mode: modeOf(state.mode, work?.[threadId]?.role ?? null),
        openItems: state.items.filter((item) => item.status !== "done").length,
        helpers: helpers.length,
        helpersRunning: helpers.filter((helper) => helper.run.state === "running").length,
        mismatches: mismatches({ state, helpers, nowMs, threadId }).length,
        lastActivityAt: last,
      };
    })
    .filter((chat) => chat.run.state !== "closed")
    .toSorted(
      (a, b) =>
        b.helpersRunning - a.helpersRunning ||
        b.mismatches - a.mismatches ||
        ((b.lastActivityAt ?? "") > (a.lastActivityAt ?? "") ? 1 : -1),
    );
}
