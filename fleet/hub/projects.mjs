// Repo pages on the hub: each app's About, Objectives (Now / Next / Later), backlog and the three
// agents working on it. Stored as two sections of the desk notes — `projects` (one entry per app)
// and `backlog` (one entry per item) — so they share its versioning, history and nightly backup.
// Every function here is pure: it edits the document it is given and returns what changed.

const LANES = ["now", "next", "later", "parked", "done"];
const KINDS = ["error", "update", "feedback", "idea"];
const OBJECTIVE_LANES = ["now", "next", "later"];
const AGENT_ROLES = ["frontend", "developer", "maintenance"];

const ROLE_NAMES = {
  frontend: "Front-end developer",
  developer: "Developer agent",
  maintenance: "Maintenance agent",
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

function ensure(doc) {
  doc.projects ??= {};
  doc.backlog ??= {};
  return doc;
}

/**
 * Adds a backlog item. An open item of the same app, kind and title is not duplicated: its count
 * goes up and it moves back out of Done. Returns `{ item, repeated }`, or `{ error }`.
 */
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
 * Changes one item: `lane` (move it), `agent` (who has it; null lets it go), `title`, `link`.
 * Returns `{ item }` or `{ error }`.
 */
export function updateBacklogItem(doc, id, change, at) {
  ensure(doc);
  const existing = doc.backlog[id];
  if (!existing) return { error: "no such item" };
  const item = { ...existing, updatedAt: at };
  if (change?.lane !== undefined) {
    if (!LANES.includes(change.lane)) return { error: `lane must be one of ${LANES.join(", ")}` };
    item.lane = change.lane;
    if (change.lane === "done") item.agent = null;
  }
  if (change?.agent !== undefined) {
    if (change.agent !== null && !AGENT_ROLES.includes(change.agent))
      return { error: `agent must be one of ${AGENT_ROLES.join(", ")} or null` };
    item.agent = change.agent;
    if (change.agent && item.lane !== "now") item.lane = "now";
  }
  if (change?.title !== undefined) {
    const title = line(change.title, 200);
    if (!title) return { error: "title can't be empty" };
    item.title = title;
  }
  if (change?.link !== undefined) item.link = line(change.link, 500);
  doc.backlog[id] = item;
  return { item };
}

/**
 * Edits an app's page: `vision`, `goals`, `nextStep` (one line each) and `objectives`
 * (`{ now?, next?, later? }`, each a list of lines). Only the fields given change.
 */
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
    if (!apps.has(app)) apps.set(app, { app, open: 0, now: 0, agents: 0 });
    return apps.get(app);
  };
  for (const app of Object.keys(doc.projects)) touch(app);
  for (const item of Object.values(doc.backlog)) {
    const row = touch(item.app);
    if (item.lane !== "done") row.open += 1;
    if (item.lane === "now") row.now += 1;
  }
  for (const work of Object.values(doc.work ?? {})) {
    if (AGENT_ROLES.includes(work?.role)) touch(work.app).agents += 1;
  }
  return [...apps.values()].sort((a, b) => a.app.localeCompare(b.app));
}

/** Where an agent is: working (changed in the last 10 minutes), waiting on Rigo, or idle. */
function agentState(work, nowMs) {
  if (work.waitingOnRigo) return "waiting";
  const at = Date.parse(work.updatedAt ?? "") || 0;
  return nowMs - at < 10 * 60 * 1000 ? "working" : "idle";
}

/** One app's whole page: About, Objectives, backlog by lane, the iteration board, the roster. */
export function projectView(doc, appName, nowMs = Date.now()) {
  ensure(doc);
  const app = appKey(appName);
  const page = doc.projects[app] ?? {};
  const items = Object.values(doc.backlog)
    .filter((item) => item.app === app)
    .sort(
      (a, b) =>
        (b.count ?? 1) - (a.count ?? 1) || String(b.updatedAt).localeCompare(String(a.updatedAt)),
    );
  const backlog = Object.fromEntries(LANES.map((lane) => [lane, []]));
  for (const item of items) backlog[item.lane]?.push(item);
  const roster = AGENT_ROLES.map((role) => {
    const chats = Object.entries(doc.work ?? {})
      .filter(([, work]) => work?.app === app && work?.role === role)
      .sort(([, a], [, b]) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const [threadId, work] = chats[0] ?? [];
    return {
      role,
      name: ROLE_NAMES[role],
      threadId: threadId ?? null,
      state: work ? agentState(work, nowMs) : "none",
      on: work?.on ?? null,
      next: work?.next ?? null,
      ask: work?.ask ?? null,
      items: items.filter((item) => item.agent === role && item.lane !== "done").map((i) => i.id),
    };
  });
  return {
    app,
    vision: page.vision ?? null,
    goals: page.goals ?? null,
    nextStep: page.nextStep ?? null,
    objectives: { now: [], next: [], later: [], ...page.objectives },
    backlog,
    board: { now: backlog.now, parked: backlog.parked, nextStep: page.nextStep ?? null },
    roster,
    updatedAt: page.updatedAt ?? null,
  };
}
