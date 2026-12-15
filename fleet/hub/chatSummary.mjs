// The hub's view of every machine's chats: what each machine's T3 last reported
// (apps/server/src/background/FleetHubReporter.ts), read as plain JSON. Served at /fleet/status
// for the repo pages, the machines page and desk.mjs.

const OFFLINE_MS = 5 * 60_000;
const WORKING = new Set(["preparing", "queued", "starting", "running", "waiting"]);

const time = (value) => {
  const ms = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isNaN(ms) ? null : ms;
};

/** Waiting on Rigo: an approval or a question the agent asked. */
export function needsYou(thread) {
  const request = thread.pendingRuntimeRequest;
  return request != null && request.kind !== "auth_refresh";
}

/** A run is active, and not parked waiting on another thread. */
export function working(thread) {
  if (needsYou(thread)) return false;
  const status = thread.activityRunStatus ?? thread.status;
  if (!WORKING.has(status)) return false;
  return !(status === "running" && thread.blockedOnThreadWait === true);
}

function since(thread) {
  if (needsYou(thread)) return thread.updatedAt ?? null;
  if (working(thread)) return thread.activityRunStartedAt ?? thread.latestRunStartedAt ?? null;
  return thread.latestRunCompletedAt ?? thread.updatedAt ?? null;
}

function pullRequestUrls(thread) {
  const urls = (thread.pullRequests ?? [])
    .filter((link) => link?.url && link.source !== "stack-dismissed")
    .map((link) => link.url);
  const linked = thread.linkedPullRequest?.url;
  return linked && !urls.includes(linked) ? [...urls, linked] : urls;
}

/**
 * Whether the chat shows: not archived or deleted, and, unless it is asking, a top-level chat (no
 * fork, subagent or side chat) that isn't settled by hand or snoozed.
 */
function listed(thread, nowMs) {
  if (thread.archivedAt || thread.deletedAt) return false;
  if (needsYou(thread)) return true;
  if (thread.lineage?.parentThreadId) return false;
  if (thread.settledOverride === "settled") return false;
  const wake = time(thread.snoozedUntil);
  return wake === null || wake <= nowMs;
}

/** A repo belongs to the app that owns most of its Desk items. */
export function repoApps(items) {
  const counts = new Map();
  for (const item of items ?? []) {
    if (!item?.repo || !item.app) continue;
    const repo = item.repo.split("/").pop();
    const byApp = counts.get(repo) ?? new Map();
    byApp.set(item.app, (byApp.get(item.app) ?? 0) + 1);
    counts.set(repo, byApp);
  }
  const apps = new Map();
  for (const [repo, byApp] of counts) {
    apps.set(repo, [...byApp].toSorted((a, b) => b[1] - a[1])[0][0]);
  }
  return apps;
}

/**
 * `reports`: each machine's last chat report ({ environmentId, machine, at, projects, threads,
 * error }). `items`: the Desk's items, and `pages` the repo pages ({ app, repo }), for which app
 * a repo belongs to. A machine not heard from
 * for five minutes is offline and its chats are left out.
 */
/** Repo name → repo page app: the Desk's guess, then each page's own GitHub repo, which wins. */
export function projectApps(items, pages = []) {
  const apps = repoApps(items);
  for (const page of pages) if (page.repo) apps.set(page.repo.split("/").pop(), page.app);
  return apps;
}

/**
 * The repo page a T3 project belongs to, by its title ("owner/t3code", or "t3code (fleet fork)"
 * with a note after the repo name); the title itself when no page claims it.
 */
export function projectApp(apps, title) {
  if (typeof title !== "string" || !title) return null;
  if ([...apps.values()].includes(title)) return title;
  const repo = title.split("/").pop();
  return apps.get(repo) ?? apps.get(repo.replace(/\s*\([^)]*\)\s*$/, "")) ?? repo;
}

export function chatSummary({ reports, items, pages = [], nowMs }) {
  const apps = projectApps(items, pages);
  const chats = [];
  const machines = [];
  // Every T3 project each machine has, with the app it maps to: where each repo lives.
  const places = [];
  for (const report of reports) {
    const online = nowMs - (time(report.at) ?? 0) <= OFFLINE_MS;
    const threads = Array.isArray(report.threads) ? report.threads : [];
    const projects = new Map((report.projects ?? []).map((p) => [p.id, p.title]));
    for (const title of projects.values()) {
      const app = projectApp(apps, title);
      if (app) places.push({ machine: report.machine, online, project: title, app });
    }
    let read = 0;
    let shown = 0;
    for (const thread of online ? threads : []) {
      if (!thread || typeof thread.id !== "string") continue;
      read += 1;
      if (!listed(thread, nowMs)) continue;
      shown += 1;
      chats.push({
        environmentId: report.environmentId,
        machine: report.machine,
        threadId: thread.id,
        title: thread.title ?? "",
        app: projectApp(apps, projects.get(thread.projectId)),
        needsYou: needsYou(thread),
        working: working(thread),
        branch: thread.branch ?? null,
        worktree: thread.worktreePath ?? null,
        pullRequests: pullRequestUrls(thread),
        since: since(thread),
      });
    }
    machines.push({
      machine: report.machine,
      at: report.at,
      online,
      error: report.error ?? null,
      chats: { sent: threads.length, read, listed: shown },
    });
  }
  return { at: new Date(nowMs).toISOString(), chats, machines, places, apps };
}

/**
 * When a chat last did something: its newest message or run, as ISO, or null. Not when its
 * machine last reported (a heartbeat, every couple of minutes, busy or not).
 */
export function threadActiveAt(thread) {
  let best = Number.NaN;
  for (const at of [
    thread?.latestUserMessageAt,
    thread?.latestRunRequestedAt,
    thread?.latestRunStartedAt,
    thread?.latestRunCompletedAt,
    thread?.activityRunStartedAt,
    thread?.createdAt,
  ]) {
    const ms = typeof at === "string" ? Date.parse(at) : Number.NaN;
    if (!Number.isNaN(ms) && !(ms <= best)) best = ms;
  }
  return Number.isNaN(best) ? null : new Date(best).toISOString();
}

/**
 * Where each chat is, from every machine's last report, offline machines and archived chats
 * included (#8 Steer): `{ title, machine, environmentId, seenAt, archived, running }` by thread
 * id. `seenAt` is when its machine last reported, so the phone can skip a chat whose machine has
 * gone quiet; `running` is a run going or a question waiting.
 */
export function chatPresence(reports) {
  const presence = new Map();
  for (const report of reports) {
    const threads = Array.isArray(report.threads) ? report.threads : [];
    for (const thread of threads) {
      if (!thread || typeof thread.id !== "string") continue;
      const previous = presence.get(thread.id);
      if (previous && String(previous.seenAt) >= String(report.at)) continue;
      presence.set(thread.id, {
        title: thread.title ?? null,
        machine: report.machine ?? null,
        environmentId: report.environmentId ?? null,
        seenAt: report.at ?? null,
        activeAt: threadActiveAt(thread),
        archived: Boolean(thread.archivedAt || thread.deletedAt),
        running: needsYou(thread) || working(thread),
      });
    }
  }
  return presence;
}

/** A roster with each chat's presence; a chat no machine reported has nulls (not verifiable). */
export function rosterWithPresence(roster, presence) {
  return roster.map((agent) => ({
    ...agent,
    chats: agent.chats.map((chat) => {
      const seen = presence.get(chat.threadId);
      return {
        ...chat,
        title: seen?.title ?? null,
        machine: seen?.machine ?? null,
        environmentId: seen?.environmentId ?? null,
        seenAt: seen?.seenAt ?? null,
        activeAt: seen?.activeAt ?? null,
        archived: seen?.archived ?? false,
        running: seen?.running ?? false,
      };
    }),
  }));
}

/**
 * Thread id → { environmentId, title, machine } from the machines' reports, plus each repo-page
 * record's chat no machine reports now, with the environment saved when it was linked (#61), so
 * Home can still open its Work Items on the right machine.
 */
export function chatPlaces(reports, records = []) {
  const chats = new Map();
  for (const report of reports)
    for (const thread of Array.isArray(report.threads) ? report.threads : [])
      if (thread?.id) {
        const activeAt = threadActiveAt(thread);
        chats.set(thread.id, {
          environmentId: report.environmentId,
          title: thread.title ?? null,
          machine: report.machine ?? null,
          // Only when the thread carries its times (older reports don't).
          ...(activeAt ? { activeAt } : {}),
        });
      }
  for (const record of records) {
    const chat = record?.chat;
    if (!chat?.threadId || !chat.environmentId || chats.has(chat.threadId)) continue;
    chats.set(chat.threadId, { environmentId: chat.environmentId, title: null, machine: null });
  }
  return chats;
}
