// Repo pages on the hub: each app's About, Objectives (Now / Next / Later), backlog and the three
// agents working on it (any number of chats per agent type). Stored as two sections of the desk notes — `projects` (one entry per app)
// and `backlog` (one entry per item) — so they share its versioning, history and nightly backup.
// Every function here is pure: it edits the document it is given and returns what changed.

import { appSetup, emptyRecord, getRecord, recordKey, recordList } from "./records.mjs";

const LANES = ["now", "next", "later", "parked", "done"];
const KINDS = ["error", "update", "feedback", "idea"];
const OBJECTIVE_LANES = ["now", "next", "later"];
// The three standing agents of a repo, plus Support (#32): a short-term fixer for a ticket or a
// one-off chat. Support chats aren't on the roster (older clients read exactly three types).
const STANDING_ROLES = ["frontend", "developer", "maintenance"];
// #71 (contract C12): a Project chat (one per feature go-live: checklist, dates, readiness, one
// status line) and a Monitoring chat (standing, per live feature or app: errors, usage, sync
// health against thresholds). Like Support they are typed chats off the roster: never code,
// merges, deploys or live changes.
const WATCH_ROLES = ["project", "monitoring"];
const AGENT_ROLES = [...STANDING_ROLES, "support", ...WATCH_ROLES];
const TICKET_IMAGE = /^[a-f0-9]{24}\.(png|jpg|gif|webp)$/;
const TICKET_TYPES = ["hotfix", "question", "issue", "request", "reconcile"];
const CHANNELS = ["teams", "email", "app", "phone", "in person"];
// open: no agent yet · working · you: waiting on Rigo · them: waiting on the person · closed
const TICKET_STATES = ["open", "working", "you", "them", "closed"];
/** What a closed ticket leaves on the backlog, so repeats show up as a count. */
const TICKET_KIND = { hotfix: "error", issue: "error", question: "feedback", request: "update" };

export const ROLE_NAMES = {
  frontend: "Front-end developer",
  developer: "Developer agent",
  maintenance: "Maintenance agent",
  support: "Support agent",
  project: "Project thread",
  monitoring: "Monitoring thread",
  // #80: fleet-wide and read-only (runs on Codex); files findings on the Accountability list.
  auditor: "Auditor",
};

/** Trimmed single-line text, or null when empty. */
function line(value, max = 300) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

/** Many lines (an objectives list), each trimmed, empties dropped. */
function lines(value, max = 40) {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split("\n") : [];
  return list
    .map((entry) => line(entry))
    .filter(Boolean)
    .slice(0, max);
}

/** The app's key as the Desk writes it elsewhere (its display name). */
function appKey(value) {
  return line(value, 80);
}

/** Same title, ignoring case, spacing and punctuation: how a repeated error is recognised. */
function sameTitle(a, b) {
  const plain = (text) =>
    String(text)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  return plain(a) === plain(b);
}

/** The sections every repo page reads, added when missing (done once on the hub's shared notes). */
export function ensure(doc) {
  doc.projects ??= {};
  doc.backlog ??= {};
  doc.tickets ??= {};
  return doc;
}

/**
 * Adds a backlog item. An open item of the same app, kind and title is not duplicated: its count
 * goes up and it moves back out of Done. Returns `{ item, repeated }`, or `{ error }`.
 */
/** A ticket's summary as a backlog item keeps it (closing a ticket files it), or null. */
function ticketSummary(summary) {
  if (!summary || typeof summary !== "object") return null;
  const kept = {};
  for (const field of ["issue", "resolution", "procore"]) {
    const text = line(summary[field], 1200);
    if (text) kept[field] = text;
  }
  return Object.keys(kept).length ? { ...kept, at: summary.at ?? null } : null;
}

export function addBacklogItem(doc, input, at, newId) {
  ensure(doc);
  const app = appKey(input?.app);
  const title = line(input?.title, 200);
  const kind = KINDS.includes(input?.kind) ? input.kind : "idea";
  if (!app) return { error: "app required" };
  if (!title) return { error: "title required" };
  const existing = Object.values(doc.backlog).find(
    (item) => item.app === app && item.kind === kind && sameTitle(item.title, title),
  );
  if (existing) {
    const item = {
      ...existing,
      count: (existing.count ?? 1) + 1,
      lane: existing.lane === "done" ? "next" : existing.lane,
      ...(ticketSummary(input?.summary) ? { summary: ticketSummary(input.summary) } : {}),
      lastSeenAt: at,
      updatedAt: at,
    };
    doc.backlog[item.id] = item;
    return { item, repeated: true };
  }
  const lane = LANES.includes(input?.lane) ? input.lane : "next";
  const item = {
    id: newId,
    app,
    title,
    kind,
    lane,
    source: line(input?.source, 80),
    link: line(input?.link, 500),
    ...(ticketSummary(input?.summary) ? { summary: ticketSummary(input.summary) } : {}),
    agent: null,
    count: 1,
    createdAt: at,
    lastSeenAt: at,
    updatedAt: at,
  };
  doc.backlog[item.id] = item;
  return { item, repeated: false };
}

/**
 * A lane's order: items Rigo placed by hand (`rank`) first, then repeats (higher count) and the
 * most recently changed.
 */
function byLaneOrder(a, b) {
  const ranked = (item) => (Number.isFinite(item.rank) ? item.rank : Number.POSITIVE_INFINITY);
  return (
    ranked(a) - ranked(b) ||
    (b.count ?? 1) - (a.count ?? 1) ||
    String(b.updatedAt).localeCompare(String(a.updatedAt))
  );
}

const laneItems = (doc, app, lane) =>
  Object.values(doc.backlog)
    .filter((item) => item.app === app && item.lane === lane)
    .sort(byLaneOrder);

/** Numbers a lane's items in the order given, so it stays as Rigo left it. */
function rankLane(doc, list) {
  list.forEach((item, rank) => {
    doc.backlog[item.id] = { ...doc.backlog[item.id], rank };
  });
}

/**
 * Puts a lane in the order of `ids` (#8: drag to reorder on the phone, and its Undo). Items of
 * the lane left out keep their order after the ones given. Returns `{ lane, ids }` or `{ error }`.
 */
export function orderBacklog(doc, appName, lane, ids, at) {
  ensure(doc);
  const app = appKey(appName);
  if (!app) return { error: "app required" };
  if (!LANES.includes(lane)) return { error: `lane must be one of ${LANES.join(", ")}` };
  if (!Array.isArray(ids) || ids.length === 0) return { error: "order is a list of item ids" };
  const current = laneItems(doc, app, lane);
  const given = ids.map((id) => current.find((item) => item.id === id));
  if (given.some((item) => !item)) return { error: `every id must be a ${lane} item of ${app}` };
  const rest = current.filter((item) => !ids.includes(item.id));
  rankLane(doc, [...new Set(given), ...rest]);
  for (const item of given) doc.backlog[item.id].updatedAt = at;
  return { lane, ids: laneItems(doc, app, lane).map((item) => item.id) };
}

/**
 * Changes `lane`, `position` (#8), `agent`, `queuedFor`, `title`, `link`. #15: into Now with no
 * agent or queue, the Developer gets it, queued on `liveChat(doc, app, role)`; a new `agent`
 * re-queues on its live chat; leaving Now drops the agent. Returns `{ item }` or `{ error }`.
 */
export function updateBacklogItem(doc, id, change, at, liveChat = () => null) {
  ensure(doc);
  const existing = doc.backlog[id];
  if (!existing) return { error: "no such item" };
  const item = { ...existing, updatedAt: at };
  if (change?.position !== undefined && !["top", "bottom"].includes(change.position))
    return { error: "position is top or bottom" };
  if (change?.lane !== undefined) {
    if (!LANES.includes(change.lane)) return { error: `lane must be one of ${LANES.join(", ")}` };
    if (change.lane !== existing.lane) delete item.rank;
    item.lane = change.lane;
    if (change.lane !== "now" && existing.lane === "now") item.agent = null;
    if (change.lane === "done") item.agent = null;
    // #15: Parked holds an item back from every chat, so it leaves any chat's queue; so does Done.
    if (change.lane === "parked" || change.lane === "done") delete item.queuedFor;
  }
  if (change?.agent !== undefined) {
    if (change.agent !== null && !AGENT_ROLES.includes(change.agent))
      return { error: `agent must be one of ${AGENT_ROLES.join(", ")} or null` };
    item.agent = change.agent;
    if (change.agent && item.lane !== "now") {
      item.lane = "now";
      delete item.rank;
    }
    // #15: the Now row's agent chip: re-queue on that agent's live chat, or nobody's.
    if (change.queuedFor === undefined && roleOfQueue(doc, item) !== change.agent) {
      const threadId = change.agent ? liveChat(doc, item.app, change.agent) : null;
      if (threadId) item.queuedFor = { threadId, at };
      else delete item.queuedFor;
    }
  } else if (
    change?.lane === "now" &&
    existing.lane !== "now" &&
    change.queuedFor === undefined &&
    !item.queuedFor
  ) {
    // #15: into Now with nobody on it: the Developer has it, queued on its live chat if any.
    item.agent ??= "developer";
    const threadId = liveChat(doc, item.app, item.agent);
    if (threadId) item.queuedFor = { threadId, at };
  } else if (change?.lane === "now" && existing.lane !== "now" && item.queuedFor && !item.agent) {
    item.agent = roleOfQueue(doc, item);
  }
  if (change?.queuedFor !== undefined) {
    const queued = queueFor(doc, item, change.queuedFor, at);
    if (queued.error) return queued;
    if (item.lane === "now" && item.queuedFor) item.agent = roleOfQueue(doc, item);
  }
  if (change?.title !== undefined) {
    const title = line(change.title, 200);
    if (!title) return { error: "title can't be empty" };
    item.title = title;
  }
  if (change?.link !== undefined) item.link = line(change.link, 500);
  doc.backlog[id] = item;
  if (change?.position !== undefined) {
    const others = laneItems(doc, item.app, item.lane).filter((other) => other.id !== id);
    rankLane(doc, change.position === "top" ? [item, ...others] : [...others, item]);
  }
  return { item: doc.backlog[id] };
}

/**
 * #15: queues a backlog item on one of its repo's agent chats, for that chat's downtime: the hub
 * hands it over once the chat goes idle (backlogQueue.mjs). `threadId` null pulls it back. A
 * parked item leaves Parked for Next when queued; a Done item can't be queued.
 */
function queueFor(doc, item, threadId, at) {
  if (threadId === null) {
    delete item.queuedFor;
    return {};
  }
  if (typeof threadId !== "string" || !threadId.trim())
    return { error: "queuedFor is a chat id or null" };
  const work = doc.work?.[threadId];
  if (!work || work.app !== item.app || !AGENT_ROLES.includes(work.role))
    return { error: `that chat isn't one of ${item.app}'s agents` };
  if (item.lane === "done") return { error: "a done item can't be queued" };
  if (item.lane === "parked") {
    item.lane = "next";
    delete item.rank;
  }
  if (item.queuedFor?.threadId !== threadId) item.queuedFor = { threadId, at };
  return {};
}

/** #15: the agent role of the chat an item is queued on; null when not queued. */
function roleOfQueue(doc, item) {
  const role = doc.work?.[item.queuedFor?.threadId ?? ""]?.role;
  return AGENT_ROLES.includes(role) ? role : null;
}

/** A machine quiet this long has its chats skipped (as the web's chatPresence.ts). */
const QUIET_MS = 24 * 60 * 60 * 1000;
/** A machine heard from this recently is online. */
const ONLINE_MS = 5 * 60 * 1000;

/**
 * #15: an agent type's live chat for a repo, the same choice the repo page makes for Steer and
 * the agent cards (apps/web/src/fleet/phoneRepos/chatPresence.ts): reported in the last day and
 * not archived; running first, then on a machine reporting now, then working, then newest.
 * `presence` is chatSummary's chatPresence map. Null when none is live.
 */
export function liveAgentChat(doc, app, role, presence, nowMs) {
  // The agent's record names its chat: queued work goes there whenever it is live.
  const recorded = getRecord(doc, app, role)?.chat?.threadId;
  const chats = Object.entries(doc.work ?? {})
    .filter(([, work]) => work?.app === app && work?.role === role)
    .sort(([, a], [, b]) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  let best = null;
  for (const [threadId, work] of chats) {
    const seen = presence.get(threadId);
    const seenMs = seen?.seenAt ? Date.parse(seen.seenAt) : Number.NaN;
    if (!seen || seen.archived || Number.isNaN(seenMs) || nowMs - seenMs > QUIET_MS) continue;
    const state = agentState(work, nowMs);
    const score =
      (threadId === recorded ? 16 : 0) +
      (seen.running ? 8 : 0) +
      (nowMs - seenMs <= ONLINE_MS ? 4 : 0) +
      (state === "waiting" || state === "working" ? 2 : 0);
    if (!best || score > best.score) best = { threadId, score };
  }
  return best?.threadId ?? null;
}

/** #15: the items queued on a chat, oldest first (the order the hub hands them over in). */
export function queuedOn(doc, threadId) {
  return Object.values(doc.backlog ?? {})
    .filter(
      (item) =>
        item.queuedFor?.threadId === threadId && item.lane !== "parked" && item.lane !== "done",
    )
    .sort(
      (a, b) =>
        String(a.queuedFor.at).localeCompare(String(b.queuedFor.at)) ||
        String(a.id).localeCompare(String(b.id)),
    );
}

/**
 * Edits an app's page: `vision`, `goals`, `nextStep` (one line each) and `objectives`
 * (`{ now?, next?, later? }`, each a list of lines). Only the fields given change.
 */
const GITHUB_REPO = /^[\w.-]+\/[\w.-]+$/;

export function updateProject(doc, appName, change, at) {
  ensure(doc);
  const app = appKey(appName);
  if (!app) return { error: "app required" };
  const page = {
    vision: null,
    goals: null,
    nextStep: null,
    objectives: { now: [], next: [], later: [] },
    ...doc.projects[app],
  };
  page.objectives = { now: [], next: [], later: [], ...page.objectives };
  for (const field of ["vision", "goals", "nextStep"]) {
    if (change?.[field] !== undefined) page[field] = line(change[field], 600);
  }
  if (change?.repo !== undefined) {
    const repo = line(change.repo, 200);
    if (repo && !GITHUB_REPO.test(repo)) return { error: "repo must look like owner/name" };
    page.repo = repo || null;
  }
  // The machine this repo lives on (its hostname as the machine reports it); null clears it.
  if (change?.machine !== undefined) page.machine = line(change.machine, 80);
  // The app's agent records hold its repo and machine now; the page's own switches still set them.
  for (const record of recordList(doc, app)) {
    if (change?.repo !== undefined) record.repo = page.repo;
    if (change?.machine !== undefined) record.machine = page.machine;
  }
  if (change?.objectives && typeof change.objectives === "object") {
    for (const lane of OBJECTIVE_LANES) {
      if (change.objectives[lane] !== undefined)
        page.objectives[lane] = lines(change.objectives[lane]);
    }
  }
  doc.projects[app] = { ...page, app, updatedAt: at };
  return { page: doc.projects[app] };
}

/** The apps that have a page, a backlog item or an agent, with their open counts. */
export function projectList(doc) {
  ensure(doc);
  const apps = new Map();
  const touch = (app) => {
    if (!app) return null;
    if (!apps.has(app)) apps.set(app, { app, open: 0, now: 0, agents: 0, tickets: 0 });
    return apps.get(app);
  };
  for (const app of Object.keys(doc.projects)) touch(app);
  // The GitHub repo (owner/name) a page is for, so T3 can match it to a project (Quick Add).
  for (const [app, page] of Object.entries(doc.projects)) {
    const repo = appSetup(doc, app).repo ?? page?.repo;
    if (repo) apps.get(app).repo = repo;
  }
  for (const item of Object.values(doc.backlog)) {
    const row = touch(item.app);
    if (item.lane !== "done") row.open += 1;
    if (item.lane === "now") row.now += 1;
  }
  for (const ticket of Object.values(doc.tickets)) {
    if (ticket.state !== "closed") touch(ticket.app).tickets += 1;
  }
  for (const work of Object.values(doc.work ?? {})) {
    if (AGENT_ROLES.includes(work?.role)) touch(work.app).agents += 1;
  }
  return [...apps.values()].sort((a, b) => a.app.localeCompare(b.app));
}

/** Each repo page's app and GitHub repo, for matching a chat's project to its page. */
export function repoPages(doc) {
  return projectList(doc).map(({ app }) => ({ app, repo: projectView(doc, app).repo }));
}

/** Where an agent is: working (changed in the last 10 minutes), waiting on Rigo, or idle. */
function agentState(work, nowMs) {
  if (work.waitingOnRigo) return "waiting";
  const at = Date.parse(work.updatedAt ?? "") || 0;
  return nowMs - at < 10 * 60 * 1000 ? "working" : "idle";
}

function agentChat(threadId, work, nowMs, queued = []) {
  return {
    queued: queued.map((item) => ({ id: item.id, title: item.title, at: item.queuedFor.at })),
    threadId,
    state: agentState(work, nowMs),
    waitingFor: work.waitingOnRigo ?? null,
    on: work.on ?? null,
    next: work.next ?? null,
    ask: work.ask ?? null,
    updatedAt: work.updatedAt ?? null,
  };
}

/**
 * Sets one chat's agent type for an app (frontend, developer, maintenance), or clears it with
 * null so the chat is a plain chat again. Other chats of the same type keep theirs.
 */
export function setAgentRole(doc, appName, threadId, role, at, feature = null) {
  const app = appKey(appName);
  if (!app) return { error: "app required" };
  if (typeof threadId !== "string" || !threadId.trim()) return { error: "chat required" };
  if (role !== null && !AGENT_ROLES.includes(role))
    return { error: `type must be one of ${AGENT_ROLES.join(", ")} or null` };
  doc.work ??= {};
  const existing = doc.work[threadId];
  if (role === null) {
    if (!existing || existing.app !== app || !AGENT_ROLES.includes(existing.role))
      return { error: "no such agent" };
    const { role: _dropped, ...rest } = existing;
    doc.work[threadId] = { ...rest, updatedAt: at };
    return { agent: { threadId, role: null } };
  }
  doc.work[threadId] = {
    items: [],
    next: null,
    ...existing,
    role,
    app,
    updatedAt: at,
  };
  delete doc.work[threadId].retired;
  // Support is short-term (#32): it keeps the day it started, so the audit can flag one left open.
  if (role === "support") doc.work[threadId].supportSince ??= at;
  else delete doc.work[threadId].supportSince;
  // #71: the feature a Project thread takes live, or a Monitoring thread watches.
  const named =
    typeof feature === "string" ? feature.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  if (WATCH_ROLES.includes(role) && named) doc.work[threadId].feature = named;
  // The first chat of a type becomes its record's chat; moving a record is a records change.
  const key = recordKey(app, role);
  if (STANDING_ROLES.includes(role) && !doc.records?.[key]?.chat) {
    const page = doc.projects?.[app] ?? {};
    doc.records ??= {};
    doc.records[key] = {
      ...emptyRecord(app, role, at),
      repo: page.repo ?? null,
      machine: page.machine ?? null,
      ...doc.records[key],
      chat: { threadId, environmentId: null, since: at },
      updatedAt: at,
    };
    doc.work[threadId].record = key;
  }
  // A chat made an agent no longer waits to be reconciled, and no longer helps a planner.
  delete doc.work[threadId].reconciled;
  delete doc.work[threadId].parent;
  return { agent: { threadId, role } };
}

/**
 * Where a repo lives: its home machine (set on the page) against the machines whose T3 has a
 * project for it or a chat in it. `places` is chatSummary's `places` ({ machine, online, app,
 * project }) and `chats` its chats. Warnings are the cleanup list: the repo on a machine that
 * isn't its home, twice on one machine, or missing from its home.
 */
export function machineCheck(app, home, places = [], chats = []) {
  const byMachine = new Map();
  const at = (machine, online) => {
    if (!byMachine.has(machine))
      byMachine.set(machine, { machine, online: false, projects: [], chats: 0 });
    const row = byMachine.get(machine);
    row.online ||= online === true;
    return row;
  };
  for (const place of places) {
    if (place.app !== app) continue;
    const row = at(place.machine, place.online);
    if (!row.projects.includes(place.project)) row.projects.push(place.project);
  }
  for (const chat of chats) if (chat.app === app) at(chat.machine, true).chats += 1;
  const foundOn = [...byMachine.values()].sort(
    (a, b) => (b.machine === home) - (a.machine === home) || a.machine.localeCompare(b.machine),
  );
  const warnings = [];
  if (!home && foundOn.length > 1)
    warnings.push(`On ${foundOn.length} machines and no home machine set: pick one.`);
  if (home && !byMachine.has(home))
    warnings.push(`Not found on ${home}, its home machine (or ${home} hasn't reported).`);
  for (const row of foundOn) {
    if (home && row.machine !== home)
      warnings.push(
        `Also on ${row.machine}${row.chats ? ` with ${row.chats} open chat${row.chats === 1 ? "" : "s"}` : ""}: not its home machine.`,
      );
    if (row.projects.length > 1)
      warnings.push(
        `${row.machine} has it as ${row.projects.length} projects (${row.projects.join(", ")}): keep one.`,
      );
  }
  return { home: home ?? null, foundOn, warnings };
}

/** One app's whole page: About, Objectives, backlog by lane, the iteration board, the roster. */
export function projectView(doc, appName, nowMs = Date.now()) {
  ensure(doc);
  const app = appKey(appName);
  const page = doc.projects[app] ?? {};
  const items = Object.values(doc.backlog)
    .filter((item) => item.app === app)
    .sort(byLaneOrder);
  const backlog = Object.fromEntries(LANES.map((lane) => [lane, []]));
  for (const item of items) backlog[item.lane]?.push(item);
  // Every chat carries its own agent type; a type can have any number of chats, newest first.
  // The type's top-level fields are its newest chat's, for readers that show one per type.
  const roster = STANDING_ROLES.map((role) => {
    const chats = Object.entries(doc.work ?? {})
      .filter(([, work]) => work?.app === app && work?.role === role)
      .sort(([, a], [, b]) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map(([threadId, work]) => agentChat(threadId, work, nowMs, queuedOn(doc, threadId)));
    const newest = chats[0];
    return {
      role,
      name: ROLE_NAMES[role],
      // What it is working on, in a few words, with who set it and when; null when unset.
      title: getRecord(doc, app, role)?.title ?? null,
      threadId: newest?.threadId ?? null,
      state: newest?.state ?? "none",
      waitingFor: newest?.waitingFor ?? null,
      on: newest?.on ?? null,
      next: newest?.next ?? null,
      ask: newest?.ask ?? null,
      chats,
      items: items.filter((item) => item.agent === role && item.lane !== "done").map((i) => i.id),
    };
  });
  const setup = appSetup(doc, app);
  return {
    app,
    vision: page.vision ?? null,
    goals: page.goals ?? null,
    nextStep: page.nextStep ?? null,
    repo: setup.repo ?? page.repo ?? null,
    machine: setup.machine ?? page.machine ?? null,
    records: recordList(doc, app),
    objectives: { now: [], next: [], later: [], ...page.objectives },
    backlog,
    board: { now: backlog.now, parked: backlog.parked, nextStep: page.nextStep ?? null },
    roster,
    // #32: the repo's Support chats (short-term), newest first.
    support: Object.entries(doc.work ?? {})
      .filter(([, work]) => work?.app === app && work?.role === "support")
      .sort(([, a], [, b]) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .map(([threadId, work]) => ({
        ...agentChat(threadId, work, nowMs, queuedOn(doc, threadId)),
        since: work.supportSince ?? null,
        ticket:
          Object.values(doc.tickets ?? {}).find((t) => t.agent === threadId && t.state !== "closed")
            ?.id ?? null,
      })),
    // #71: Project threads (one per feature go-live) and Monitoring threads, newest first.
    ...Object.fromEntries(
      WATCH_ROLES.map((role) => [
        role,
        Object.entries(doc.work ?? {})
          .filter(([, work]) => work?.app === app && work?.role === role)
          .sort(([, a], [, b]) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
          .map(([threadId, work]) => ({
            ...agentChat(threadId, work, nowMs, queuedOn(doc, threadId)),
            feature: work.feature ?? null,
          })),
      ]),
    ),
    tickets: ticketList(doc, app, { nowMs }),
    updatedAt: page.updatedAt ?? null,
  };
}

/**
 * Opens a ticket: `type` (hotfix, question, issue, request), `title`, and who asked (`who`,
 * `channel`, and what they said, `said`, kept as their first message). Rigo opens every ticket.
 */
export function addTicket(doc, input, at, newId) {
  ensure(doc);
  const app = appKey(input?.app);
  const title = line(input?.title, 200);
  if (!app) return { error: "app required" };
  if (!title) return { error: "title required" };
  if (!TICKET_TYPES.includes(input?.type))
    return { error: `type must be one of ${TICKET_TYPES.join(", ")}` };
  const said = line(input?.said, 2000);
  // Pictures sent with it (#2: a photo, screenshot or mark-up from the phone), by hub image id.
  const pictures = Array.isArray(input?.images)
    ? [...new Set(input.images.map(String).filter((id) => TICKET_IMAGE.test(id)))].slice(0, 12)
    : [];
  const ticket = {
    id: newId,
    app,
    type: input.type,
    title,
    who: line(input?.who, 80),
    channel: CHANNELS.includes(input?.channel) ? input.channel : null,
    state: "open",
    waitingFor: null,
    agent: null,
    branch: null,
    link: null,
    steps: [],
    messages: said ? [{ from: "them", text: said, at }] : [],
    summary: null,
    images: pictures,
    outcome: null,
    backlogId: null,
    createdAt: at,
    updatedAt: at,
    closedAt: null,
  };
  doc.tickets[ticket.id] = ticket;
  return { ticket };
}

/** The three short summaries a ticket's agent writes (#13): what happened, how it was resolved,
 * and one ready to paste into Procore. Drafted replies are retired: nobody emails from a ticket. */
export const SUMMARY_FIELDS = ["issue", "resolution", "procore"];
/** The ticket screen's three lines, kept current by its agent: what was asked, where it stands and
 * what's next. They live in the summary and stay off the backlog item a closed ticket files. */
export const LINE_FIELDS = ["asked", "stands", "next"];
const LINE_MAX = 400;
const SUMMARY_MAX = 1200;

/** Merges a `summary` change (any of the summaries and lines above) into the ticket's summary. */
function mergeSummary(existing, change, at) {
  if (!change || typeof change !== "object" || Array.isArray(change))
    return { error: "summary is { issue, resolution, procore, asked, stands, next }" };
  const given = [...SUMMARY_FIELDS, ...LINE_FIELDS].filter((field) => change[field] !== undefined);
  if (!given.length)
    return { error: "summary needs issue, resolution, procore, asked, stands or next" };
  const summary = { issue: null, resolution: null, procore: null, ...existing };
  for (const field of given)
    summary[field] = line(change[field], LINE_FIELDS.includes(field) ? LINE_MAX : SUMMARY_MAX);
  if (LINE_FIELDS.some((field) => given.includes(field))) summary.linesAt = at;
  summary.at = at;
  return { summary };
}

/**
 * Changes a ticket: agent, branch, link, title, step, heard, summary, state + waitingFor,
 * close (files it on the backlog with its summary), reopen. The hub never contacts the person
 * and nothing here drafts a reply: the agent writes the summaries, Rigo reviews and closes.
 */
export function updateTicket(doc, id, change, at, newId) {
  ensure(doc);
  const existing = doc.tickets[id];
  if (!existing) return { error: "no such ticket" };
  if (existing.state === "closed" && change?.reopen !== true)
    return { error: "ticket is closed; send reopen: true first" };
  if (change?.snooze !== undefined) return snoozeTicket(doc, existing, change);
  const ticket = {
    ...existing,
    steps: [...existing.steps],
    messages: [...existing.messages],
    updatedAt: at,
  };
  if (change?.reopen === true) {
    ticket.state = ticket.agent ? "working" : "open";
    ticket.closedAt = null;
  }
  if (change?.title !== undefined) {
    const title = line(change.title, 200);
    if (!title) return { error: "title can't be empty" };
    ticket.title = title;
  }
  for (const field of ["branch", "link"]) {
    if (change?.[field] !== undefined) ticket[field] = line(change[field], 500);
  }
  if (change?.agent !== undefined) {
    ticket.agent = line(change.agent, 200);
    if (ticket.agent && ticket.state === "open") ticket.state = "working";
    // #32: a ticket's chat with no agent type becomes the repo's Support agent for it.
    if (ticket.agent && !AGENT_ROLES.includes(doc.work?.[ticket.agent]?.role))
      setAgentRole(doc, ticket.app, ticket.agent, "support", at);
  }
  if (change?.step !== undefined) {
    const text = line(change.step, 300);
    if (!text) return { error: "step can't be empty" };
    ticket.steps.push({ text, at });
  }
  if (change?.heard !== undefined) {
    const text = line(change.heard, 2000);
    if (!text) return { error: "heard can't be empty" };
    ticket.messages.push({ from: "them", text, at });
    if (ticket.state === "them") ticket.state = ticket.agent ? "working" : "open";
  }
  if (change?.draft !== undefined || change?.sent !== undefined)
    return { error: "drafted replies are retired; write the summary (issue, resolution, procore)" };
  if (change?.summary !== undefined) {
    const merged = mergeSummary(ticket.summary, change.summary, at);
    if (merged.error) return merged;
    ticket.summary = merged.summary;
  }
  if (change?.state !== undefined) {
    if (!TICKET_STATES.includes(change.state) || change.state === "closed")
      return { error: `state must be one of open, working, you, them (close with close)` };
    ticket.state = change.state;
    ticket.waitingFor = null;
  }
  if (change?.waitingFor !== undefined) ticket.waitingFor = line(change.waitingFor, 200);
  if (change?.close !== undefined) {
    const outcome = line(change.close, 600);
    if (!outcome) return { error: "say how it ended" };
    // A reconcile carries its chats' work onto the backlog itself; it isn't a backlog item.
    const filed =
      ticket.type === "reconcile"
        ? { item: null }
        : addBacklogItem(
            doc,
            {
              app: ticket.app,
              title: ticket.title,
              kind: TICKET_KIND[ticket.type],
              source: ticket.who ? `Ticket from ${ticket.who}` : "Ticket",
              link: ticket.link,
              lane: "done",
              summary: ticket.summary,
            },
            at,
            newId ?? `t-${ticket.id}`,
          );
    ticket.state = "closed";
    ticket.waitingFor = null;
    ticket.outcome = outcome;
    ticket.closedAt = at;
    ticket.backlogId = filed.item?.id ?? null;
  }
  // A snooze lasts until the ticket moves on: any change of state brings it back.
  if (ticket.state !== existing.state) ticket.snoozedUntil = null;
  doc.tickets[id] = ticket;
  return { ticket };
}

/**
 * Snoozes a ticket off the phone's Urgent (#2) until a time; `snooze: null` (or a time already
 * past) un-snoozes it. Rigo's alone: an agent can't hide a ticket from him. It isn't a change to
 * the ticket, so its updated time and order stay.
 */
function snoozeTicket(doc, existing, change) {
  if (change.by === "agent") return { error: "Only Rigo snoozes a ticket." };
  let snoozedUntil = null;
  if (change.snooze !== null) {
    const until = Date.parse(String(change.snooze));
    if (!Number.isFinite(until)) return { error: "snooze is a date and time, or null" };
    snoozedUntil = new Date(until).toISOString();
  }
  const ticket = { ...existing, snoozedUntil };
  doc.tickets[existing.id] = ticket;
  return { ticket };
}

/** Whether a ticket is snoozed at `nowMs`. */
export const ticketSnoozed = (ticket, nowMs) =>
  Boolean(ticket.snoozedUntil) && Date.parse(ticket.snoozedUntil) > nowMs;

const TICKET_ORDER = { you: 0, working: 1, open: 2, them: 3, closed: 4 };

/** Tickets, optionally of one app: open ones first (waiting on Rigo at the top), hot fixes first. */
export function ticketList(doc, appName = null, { closedDays = 7, nowMs = Date.now() } = {}) {
  ensure(doc);
  const app = appName ? appKey(appName) : null;
  return Object.values(doc.tickets)
    .filter((t) => !app || t.app === app)
    .filter(
      (t) =>
        t.state !== "closed" ||
        nowMs - (Date.parse(t.closedAt ?? "") || 0) < closedDays * 24 * 3600 * 1000,
    )
    .sort(
      (a, b) =>
        TICKET_ORDER[a.state] - TICKET_ORDER[b.state] ||
        (a.type === "hotfix" ? 0 : 1) - (b.type === "hotfix" ? 0 : 1) ||
        String(b.updatedAt).localeCompare(String(a.updatedAt)),
    );
}

/**
 * The hub home ("Your repos"): every repo's Now objective, backlog counts, three agents and open
 * tickets, plus what is waiting on Rigo across all of them (tickets first).
 */
export function homeView(doc, nowMs = Date.now(), openChats = []) {
  // Known apps with older chats show too, so a repo not yet moved to its page isn't hidden.
  const apps = new Set(projectList(doc).map(({ app }) => app));
  for (const chat of openChats) if (chat.app && doc.apps?.[chat.app]) apps.add(chat.app);
  const repos = [...apps]
    .sort((a, b) => a.localeCompare(b))
    .map((app) => {
      const view = projectView(doc, app, nowMs);
      const open = LANES.filter((lane) => lane !== "done").reduce(
        (sum, lane) => sum + view.backlog[lane].length,
        0,
      );
      return {
        app,
        // #95: the GitHub repo names the page's /repos/<name> address in T3.
        repo: view.repo ?? null,
        now: view.objectives.now[0] ?? null,
        machine: view.machine,
        open,
        inNow: view.backlog.now.length,
        roster: view.roster,
        tickets: view.tickets.filter((t) => t.state !== "closed"),
        closedThisWeek: view.tickets.filter((t) => t.state === "closed").length,
        olderChats: olderChats(doc, app, openChats).length,
        // #48: open chats not set as one of the agents, so the list can show them.
        otherChats: otherChats(doc, app, openChats),
      };
    });
  const hotfixFirst = (a, b) => (a.type === "hotfix" ? 0 : 1) - (b.type === "hotfix" ? 0 : 1);
  const waiting = [
    ...repos
      .flatMap((repo) =>
        repo.tickets
          .filter((t) => t.state === "you")
          .map((t) => ({
            app: repo.app,
            kind: "ticket",
            id: t.id,
            type: t.type,
            who: t.who,
            what: t.waitingFor ?? t.title,
          })),
      )
      .sort(hotfixFirst),
    ...repos.flatMap((repo) =>
      repo.roster.flatMap((agent) =>
        agent.chats
          .filter((chat) => chat.state === "waiting")
          .map((chat) => ({
            app: repo.app,
            kind: "agent",
            role: agent.role,
            name: agent.name,
            threadId: chat.threadId,
            what: chat.waitingFor ?? chat.on,
          })),
      ),
    ),
  ];
  return { repos, waiting };
}

/**
 * The repo's open chats from before the repo page: not one of its three agents, not a ticket's
 * agent, not already reconciled. `openChats` is the hub status's `chats`; `rows` its Board rows.
 */
export function olderChats(doc, appName, openChats, rows = []) {
  ensure(doc);
  const app = appKey(appName);
  const ticketAgents = new Set(
    Object.values(doc.tickets)
      .map((t) => t.agent)
      .filter(Boolean),
  );
  return openChats
    .filter((chat) => chat.app === app)
    .filter((chat) => {
      const work = doc.work?.[chat.threadId];
      return (
        !AGENT_ROLES.includes(work?.role) && !ticketAgents.has(chat.threadId) && !work?.reconciled
      );
    })
    .map((chat) => {
      const work = doc.work?.[chat.threadId] ?? {};
      const row = rows.find((r) => r.key === `chat:${chat.environmentId}:${chat.threadId}`);
      return {
        ...chat,
        role: work.role ?? null,
        items: [...new Set((work.items ?? []).filter((i) => !i.until).map((i) => i.url))],
        next: work.next ?? null,
        board: row ? { verb: row.verb, ask: row.ask, lastMove: row.lastMove?.text ?? null } : null,
      };
    });
}

/**
 * #16: the repo's open chats that aren't one of its agents (plain chats, older chats and ticket
 * chats alike), so the repo page can show them and give each a type. `openChats` is the hub
 * status's `chats`. An open ticket's chat names its ticket.
 */
export function otherChats(doc, appName, openChats) {
  ensure(doc);
  const app = appKey(appName);
  const ticketOf = new Map(
    Object.values(doc.tickets)
      // A closed ticket's chat is a plain chat again.
      .filter((t) => t.agent && t.state !== "closed")
      .sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)))
      .map((t) => [t.agent, { id: t.id, title: t.title, state: t.state }]),
  );
  const seen = new Set();
  return openChats
    .filter((chat) => chat.app === app && !AGENT_ROLES.includes(doc.work?.[chat.threadId]?.role))
    .filter((chat) => !seen.has(chat.threadId) && seen.add(chat.threadId))
    .map((chat) => ({
      threadId: chat.threadId,
      title: chat.title ?? "",
      machine: chat.machine ?? null,
      environmentId: chat.environmentId ?? null,
      working: Boolean(chat.working),
      ticket: ticketOf.get(chat.threadId) ?? null,
    }))
    .sort((a, b) => (a.ticket ? 1 : 0) - (b.ticket ? 1 : 0) || a.title.localeCompare(b.title));
}

/** Marks an older chat reconciled: where its work went. Rigo archives the chat in T3. */
export function reconcileChat(doc, threadId, note, at) {
  const text = line(note, 300);
  if (!text) return { error: "say where its work went" };
  doc.work ??= {};
  const work = doc.work[threadId] ?? { items: [], next: null };
  doc.work[threadId] = { ...work, reconciled: { at, note: text }, updatedAt: at };
  return { reconciled: doc.work[threadId] };
}
