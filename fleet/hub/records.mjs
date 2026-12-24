// One record per (app, agent mode): repo, branches, home machine, chat, test address. Work Items
// stay keyed by the chat that owns them (doc.workItems[threadId]) and name their record; moving a
// record's chat moves them, and requests to a chat it left resolve to the current one.

import { keepWakes, sendOn, tellAgent } from "./workItems.mjs";

export const AGENT_MODES = ["frontend", "developer", "maintenance"];
const GITHUB_REPO = /^[\w.-]+\/[\w.-]+$/;
const BRANCH = /^[\w./-]{1,120}$/;
const THREAD = /^[\w:.%-]{8,300}$/;
const MAX_PAST_CHATS = 20;

/** The record key for an app's agent mode. */
export const recordKey = (app, mode) => `${app}|${mode}`;

function line(value, max = 200) {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

export function emptyRecord(app, mode, at) {
  return {
    id: recordKey(app, mode),
    app,
    mode,
    repo: null,
    repos: [],
    devBranch: null,
    prodBranch: null,
    machine: null,
    chat: null,
    pastChats: [],
    test: { port: null, tailscaleUrl: null },
    createdAt: at,
    updatedAt: at,
  };
}

/** Every record, or one app's, in mode order. */
export function recordList(doc, app = null) {
  return Object.values(doc?.records ?? {})
    .filter((record) => app === null || record.app === app)
    .sort(
      (a, b) =>
        a.app.localeCompare(b.app) || AGENT_MODES.indexOf(a.mode) - AGENT_MODES.indexOf(b.mode),
    );
}

export const getRecord = (doc, app, mode) => doc?.records?.[recordKey(app, mode)] ?? null;

/** The record whose chat this is now (`current`), or that it used to be (`past`); else null. */
export function recordOfChat(doc, threadId) {
  for (const record of Object.values(doc?.records ?? {}))
    if (record.chat?.threadId === threadId) return { record, current: true };
  for (const record of Object.values(doc?.records ?? {}))
    if (record.chat && record.pastChats?.some((past) => past.threadId === threadId))
      return { record, current: false };
  return null;
}

/** Where a chat's Work Items live now: a chat its record moved away from resolves to the new one. */
export function currentChat(doc, threadId) {
  const found = recordOfChat(doc, threadId);
  return found && !found.current ? found.record.chat.threadId : threadId;
}

/** An app's code repo and home machine from its records (frontend first), for the repo page. */
export function appSetup(doc, app) {
  const records = recordList(doc, app);
  const pick = (field) => records.find((record) => record[field])?.[field] ?? null;
  return { repo: pick("repo"), machine: pick("machine") };
}

function portOf(value) {
  if (value === null || value === "") return { port: null };
  const port = Number(value);
  return Number.isInteger(port) && port >= 1024 && port <= 65535
    ? { port }
    : { error: "port is a number from 1024 to 65535" };
}

function urlOf(value) {
  if (value === null || value === "") return { url: null };
  try {
    const url = new URL(String(value));
    return url.protocol === "http:" || url.protocol === "https:"
      ? { url: url.toString().replace(/\/$/, "") }
      : { error: "tailscaleUrl is an http(s) address" };
  } catch {
    return { error: "tailscaleUrl is an http(s) address" };
  }
}

/**
 * Creates or edits the record for an app's agent mode. Fields (only those given change): repo,
 * repos (secondary repos), devBranch, prodBranch, machine, chat ({ threadId, environmentId } or
 * null), testPort, tailscaleUrl. A new chat moves the old chat's Work Items, queued backlog items,
 * reminders and agent role to it (moveChat). Returns { record, moved? } or { error }.
 */
export function updateRecord(doc, appName, mode, change, at, options) {
  const app = line(appName, 80);
  if (!app) return { error: "app required" };
  if (!AGENT_MODES.includes(mode)) return { error: `mode is one of ${AGENT_MODES.join(", ")}` };
  doc.records ??= {};
  const key = recordKey(app, mode);
  const record = structuredClone(doc.records[key] ?? emptyRecord(app, mode, at));
  if (change?.repo !== undefined) {
    const repo = line(change.repo);
    if (repo && !GITHUB_REPO.test(repo)) return { error: "repo must look like owner/name" };
    record.repo = repo;
  }
  if (change?.repos !== undefined) {
    const list = Array.isArray(change.repos) ? change.repos : String(change.repos ?? "").split(",");
    const repos = [...new Set(list.map((entry) => line(entry)).filter(Boolean))].slice(0, 10);
    if (repos.some((repo) => !GITHUB_REPO.test(repo)))
      return { error: "repos must each look like owner/name" };
    record.repos = repos;
  }
  for (const field of ["devBranch", "prodBranch"]) {
    if (change?.[field] === undefined) continue;
    const branch = line(change[field], 120);
    if (branch && !BRANCH.test(branch)) return { error: `${field} is a branch name` };
    record[field] = branch;
  }
  if (change?.machine !== undefined) record.machine = line(change.machine, 80);
  if (change?.testPort !== undefined) {
    const { port, error } = portOf(change.testPort);
    if (error) return { error };
    record.test = { ...record.test, port };
  }
  if (change?.tailscaleUrl !== undefined) {
    const { url, error } = urlOf(change.tailscaleUrl);
    if (error) return { error };
    record.test = { ...record.test, tailscaleUrl: url };
  }
  // One port per chat: two records can't send Rigo to the same test address.
  if (record.test.port !== null) {
    const clash = recordList(doc).find(
      (other) => other.id !== key && other.test?.port === record.test.port,
    );
    if (clash)
      return { error: `Port ${record.test.port} is already ${clash.app}'s ${clash.mode} chat's.` };
  }
  let moved = null;
  if (change?.chat !== undefined) {
    const next = change.chat === null ? null : chatOf(change.chat);
    if (next?.error) return next;
    const before = record.chat;
    if (next && before?.threadId === next.threadId) {
      record.chat = { ...before, environmentId: next.environmentId ?? before.environmentId };
    } else {
      if (next) {
        const other = recordOfChat(doc, next.threadId);
        if (other?.current && other.record.id !== key)
          return { error: `That chat is already the ${other.record.mode} of ${other.record.app}.` };
      }
      if (before)
        record.pastChats = [
          ...(record.pastChats ?? []).filter((past) => past.threadId !== before.threadId),
          { ...before, until: at },
        ].slice(-MAX_PAST_CHATS);
      if (next) record.pastChats = record.pastChats.filter((p) => p.threadId !== next.threadId);
      record.chat = next ? { ...next, since: at } : null;
      if (before && next)
        moved = moveChat(doc, record, before.threadId, next.threadId, at, options);
      else if (next) claimChat(doc, record, next.threadId, at);
    }
  }
  record.updatedAt = at;
  doc.records[key] = record;
  return moved ? { record, moved } : { record };
}

/** The longest an agent's title may be: a short line of what it is working on. */
export const AGENT_TITLE_MAX = 60;

/**
 * Sets (or with an empty text clears) the short title of what an app's agent is working on, with
 * who set it (`by`: "rigo", or the chat that sent it) and when. Returns { record } or { error }.
 */
export function setRecordTitle(doc, appName, mode, text, by, at) {
  const app = line(appName, 80);
  if (!app) return { error: "app required" };
  if (!AGENT_MODES.includes(mode)) return { error: `mode is one of ${AGENT_MODES.join(", ")}` };
  if (text !== null && typeof text !== "string") return { error: "title is text" };
  const title = line(text ?? "", 400);
  if (title && title.length > AGENT_TITLE_MAX)
    return { error: `Keep the title to ${AGENT_TITLE_MAX} characters (3–6 plain words).` };
  doc.records ??= {};
  const key = recordKey(app, mode);
  const record = structuredClone(doc.records[key] ?? emptyRecord(app, mode, at));
  record.title = title ? { text: title, by: line(by, 300) ?? "rigo", at } : null;
  record.updatedAt = at;
  doc.records[key] = record;
  return { record };
}

function chatOf(value) {
  const threadId = line(typeof value === "string" ? value : value?.threadId, 300);
  if (!threadId || !THREAD.test(threadId)) return { error: "chat needs its thread id" };
  const environmentId = line(typeof value === "object" ? value?.environmentId : null, 120);
  return { threadId, environmentId };
}

/** The chat takes the record's agent role (doc.work), so the repo page and Items header agree. */
function claimChat(doc, record, threadId, at) {
  doc.work ??= {};
  const work = { items: [], next: null, ...doc.work[threadId] };
  delete work.retired;
  delete work.reconciled;
  delete work.parent;
  doc.work[threadId] = {
    ...work,
    app: record.app,
    role: record.mode,
    record: record.id,
    updatedAt: at,
  };
  if (doc.workItems?.[threadId]) doc.workItems[threadId].record = record.id;
}

/** What the new chat's agent is told when a record's work moves to it. */
export function movedMessage(record, from, state) {
  const open = (state?.items ?? []).filter((item) => item.status !== "done" && !item.stashed);
  return [
    `[Hub] This chat is now the ${record.app} ${record.mode} agent (it replaces chat ${from.slice(0, 8)}). Its open Work Items, their questions and test cards moved here:`,
    ...(open.length
      ? open.map((item) => `- #${item.number} ${item.title} (${item.status})`)
      : ["- (none open)"]),
    "",
    "Read them with `node ~/.claude/skills/dev-desk/desk.mjs items show` and follow the Work Items loop in the dev-desk skill.",
  ].join("\n");
}

/**
 * Moves a record's work to a new chat; the old one is retired. The new chat's own items follow the
 * moved ones with new numbers. `keepWaiting`: messages waiting in either chat stay until collected.
 */
export function moveChat(doc, record, from, to, at, { keepWaiting = false } = {}) {
  doc.workItems ??= {};
  const source = doc.workItems[from];
  const target = doc.workItems[to];
  let items = 0;
  if (source) {
    const state = structuredClone(source);
    for (const item of target?.items ?? []) {
      state.items.push({ ...item, number: state.nextNumber });
      state.nextNumber += 1;
    }
    state.record = record.id;
    state.movedFrom = [...(state.movedFrom ?? []), { threadId: from, at }].slice(-MAX_PAST_CHATS);
    const notice = () =>
      tellAgent(state, movedMessage(record, from, state), "next", { at, id: `moved-${at}` });
    if (keepWaiting) {
      // Neither the notice nor a later message may push out one nobody has read, and the next
      // change wake must not replace a pending one. Any other pending wake keeps its slot.
      const pending = [...(state.wake ? sendOn([state.wake], at) : []), target?.wake].filter(
        Boolean,
      );
      const slot = pending.find((wake) => wake.kind !== "changes");
      delete state.wake;
      if (slot) state.wake = slot;
      state.phoneWakes = keepWakes([
        ...sendOn(state.phoneWakes, at),
        ...(target?.phoneWakes ?? []),
        ...pending.filter((wake) => wake.kind === "changes"),
      ]);
      notice();
      state.phoneWakes = keepWakes(state.phoneWakes);
    } else {
      if (target?.phoneWakes?.length)
        state.phoneWakes = [...(state.phoneWakes ?? []), ...target.phoneWakes];
      notice();
    }
    doc.workItems[to] = state;
    delete doc.workItems[from];
    items = state.items.filter((item) => item.status !== "done").length;
  }
  let queued = 0;
  for (const item of Object.values(doc.backlog ?? {}))
    if (item.queuedFor?.threadId === from) {
      item.queuedFor = { ...item.queuedFor, threadId: to };
      queued += 1;
    }
  for (const reminder of Object.values(doc.computerReminders ?? {}))
    if (reminder.threadId === from)
      Object.assign(reminder, { threadId: to, environmentId: record.chat?.environmentId ?? null });
  claimChat(doc, record, to, at);
  if (doc.work?.[from]) {
    const { role: _role, record: _record, ...rest } = doc.work[from];
    doc.work[from] = { ...rest, retired: { at, movedTo: to, record: record.id }, updatedAt: at };
  }
  return { from, to, openItems: items, queued };
}

/**
 * Makes a record for every (app, role) a chat already has (doc.work), from the repo page's
 * settings, so existing role assignments carry over. The newest chat of a role is the record's
 * chat. Never touches a record that exists. Returns how many were made.
 */
export function migrateRecords(doc, at) {
  doc.records ??= {};
  const newest = new Map();
  for (const [threadId, work] of Object.entries(doc.work ?? {})) {
    if (!work?.app || !AGENT_MODES.includes(work.role) || work.retired) continue;
    const key = recordKey(work.app, work.role);
    const best = newest.get(key);
    if (!best || String(work.updatedAt) > String(best.work.updatedAt))
      newest.set(key, { threadId, work });
  }
  let made = 0;
  for (const [key, { threadId, work }] of newest) {
    if (doc.records[key]) continue;
    const page = doc.projects?.[work.app] ?? {};
    const record = emptyRecord(work.app, work.role, at);
    record.repo = page.repo ?? null;
    record.machine = page.machine ?? null;
    record.chat = { threadId, environmentId: null, since: at };
    doc.records[key] = record;
    doc.work[threadId] = { ...work, record: key };
    if (doc.workItems?.[threadId]) doc.workItems[threadId].record = key;
    made += 1;
  }
  return made;
}

/**
 * Records Rigo set by decision, applied once each (doc.recordSeeds remembers which), after the
 * migration, so later edits stick. `fields` go to every record of the app; `modes` per mode.
 */
export const RECORD_SEEDS = [
  {
    id: "dev-platform-2026-12-08",
    app: "Dev platform (T3 + agents)",
    fields: {
      repo: "RyanIgo/t3code",
      repos: ["cfevans/claude-setup"],
      devBranch: "fleet/dev",
      prodBranch: "fleet/main",
      machine: "rigo-HP-ENVY-TE01-3xxx",
    },
    modes: {
      frontend: {
        chat: {
          threadId: "mcp:launch:60ae3187e9d10b09ca35fce7c384b33a773057516d30da69255b50714f8139a7",
          environmentId: "fff682e6-cfd5-4bc1-956c-9b3b3d7c5048",
        },
        testPort: 5740,
      },
    },
  },
];

export function applySeeds(doc, seeds, at) {
  doc.recordSeeds ??= {};
  const applied = [];
  for (const seed of seeds) {
    if (doc.recordSeeds[seed.id]) continue;
    const modes = new Set([
      ...Object.keys(seed.modes ?? {}),
      ...recordList(doc, seed.app).map((record) => record.mode),
    ]);
    for (const mode of modes) {
      const result = updateRecord(
        doc,
        seed.app,
        mode,
        { ...seed.fields, ...seed.modes?.[mode] },
        at,
      );
      if (result.error) return { error: `${seed.id} ${mode}: ${result.error}` };
    }
    doc.recordSeeds[seed.id] = at;
    applied.push(seed.id);
  }
  return { applied };
}

/**
 * Which repo agent a chat works for (frontend, developer or maintenance): its record's
 * mode, or the role it set; a helper takes its dev thread's (`parentOf`). Null when none.
 */
export function agentModeOf(doc, threadId, parentOf = () => null) {
  const own = (id) => {
    const mode = recordOfChat(doc, id)?.record.mode ?? doc?.work?.[id]?.role;
    return AGENT_MODES.includes(mode) ? mode : null;
  };
  const mode = own(threadId);
  if (mode) return mode;
  const parent = parentOf(threadId);
  return parent && parent !== threadId ? own(parent) : null;
}
