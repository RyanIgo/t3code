// Fleet hub: a chat's Work Items move to the repo's new chat (desk.mjs items move). Built on the
// record's chat change (records.mjs updateRecord), which carries the items; this adds who may, the
// checks, everything else kept under the old chat's id, the backup's contents and the undo. Pure.

import * as NodeUtil from "node:util";

import { currentChat, recordOfChat, updateRecord } from "./records.mjs";
import { itemAsks } from "./staleAsks.mjs";
import { keepWakes, sendOn } from "./workItems.mjs";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const copy = (value) => (value === undefined ? undefined : structuredClone(value));

/** The sections a move may change; the backup compares each of their entries before and after. */
const SECTIONS = [
  "workItems",
  "records",
  "projects",
  "work",
  "backlog",
  "tickets",
  "decisions",
  "people",
  "asksReminded",
  "computerReminders",
  "rowSnoozes",
  "phoneSnoozes",
  "accountability",
];
/** What a move must carry unchanged, and what "something new was written" means for the undo. */
const CONTENT = [
  "items",
  "batches",
  "deploys",
  "chatAsks",
  "generalAsks",
  "nextNumber",
  "nextRelease",
  "mode",
  "laterTime",
  "humanVersion",
  "activity",
];
/** Sections kept by row, whose keys have the chat's id in them. */
const ROWS = ["computerReminders", "rowSnoozes", "phoneSnoozes"];
/** Written by reading the items or by the hub's own reminders, not by anyone's work. */
const READ_MARKS = new Set(["agentSeen", "pickedUpAt", "handedAt", "stallWokeAt"]);

/** The past-chat entry a move left for this chat (its items live elsewhere now), or null. */
export function movedAway(doc, threadId) {
  const found = threadId ? recordOfChat(doc, threadId) : null;
  if (!found || found.current) return null;
  const past = found.record.pastChats.find((entry) => entry.threadId === threadId);
  return past?.move ? { ...past, to: found.record.chat.threadId, record: found.record } : null;
}

/**
 * Why a write worked out for `owner` can't be saved, or null: its items moved (or a move was
 * undone) while it was on its way. Saved anyway, it would start a second list nobody sees.
 */
export function movedMeanwhile(doc, { owner, recordId }) {
  const left = recordId && doc.records?.[recordId]?.chat?.threadId !== owner;
  return left || movedAway(doc, owner)
    ? "These Work Items just moved to another chat; nothing was saved. Try again."
    : null;
}

/** The one line shown to whoever opens or names a chat whose items moved away. */
export function movedNotice(doc, threadId) {
  const moved = movedAway(doc, threadId);
  return moved
    ? `These Work Items moved to the ${moved.record.app} chat ${moved.to} on ${moved.until.slice(0, 10)}; showing that chat's.`
    : null;
}

/** Why a write from a chat whose items moved away is refused (it is read-only now), or null. */
export function movedWriteError(doc, { from, owner }) {
  const moved = movedAway(doc, from);
  return moved && moved.to === owner
    ? `Refused: this chat's Work Items moved to chat ${moved.to} on ${moved.until.slice(0, 10)}. It can read them but not change them; work from the new chat.`
    : null;
}

/**
 * The machines' reports with each moved chat's children pointing at the new chat, so running
 * helpers still count as its helpers. The same list when nothing moved.
 */
export function withMovedParents(reports, doc) {
  const to = new Map();
  for (const record of Object.values(doc?.records ?? {}))
    for (const past of record?.pastChats ?? [])
      if (past.move && record.chat) to.set(past.threadId, record.chat.threadId);
  if (to.size === 0) return [...reports];
  const point = (thread) => {
    const parent = to.get(thread?.lineage?.parentThreadId);
    const asked = to.get(thread?.delegatedFrom?.threadId);
    if (!parent && !asked) return thread;
    return {
      ...thread,
      // The new chat may itself have been opened from the old one: it is nobody's helper.
      ...(parent
        ? { lineage: { ...thread.lineage, parentThreadId: parent === thread.id ? null : parent } }
        : {}),
      ...(asked && asked !== thread.id
        ? { delegatedFrom: { ...thread.delegatedFrom, threadId: asked } }
        : {}),
    };
  };
  return [...reports].map((report) =>
    Array.isArray(report.threads) ? { ...report, threads: report.threads.map(point) } : report,
  );
}

const hasOwnItems = (state) =>
  ["items", "batches", "deploys", "chatAsks", "activity"].some(
    (field) => (state?.[field] ?? []).length > 0,
  ) || (state?.generalAsks?.comments ?? []).length > 0;

const releasing = (state) =>
  (state?.deploys ?? []).find((deploy) =>
    ["requested", "queued", "running"].includes(deploy.status),
  ) ?? null;

/**
 * Why `sender` may not preview, move or undo, or null. `owner` is the chat that has the items now;
 * `rigo` is true only for his signed-in hub page.
 */
export function moveSenderError({ rigo, sender, owner }) {
  if (rigo || (sender && sender === owner)) return null;
  return sender
    ? `Refused: only Rigo or the chat that has the items now (${owner}) may move them. Run it from that chat.`
    : "Refused: this names no chat. Run it from the chat that has the items now.";
}

/**
 * Why the items can't move now, or null. `target` is the new chat as its machine reports it
 * ({ app, archived, delegated } or null); `busyElsewhere` another chat of the repo releasing.
 */
function moveError(doc, { from, to, target, busyElsewhere, auditor }) {
  const state = doc.workItems?.[from];
  const found = recordOfChat(doc, from);
  if (!hasOwnItems(state)) return "This chat has no Work Items to move.";
  if (!found?.current)
    return "This chat isn't a repo's recorded agent, so there is no record to repoint. Set it first: records set <mode> --chat this.";
  if (!to || from === to) return "Name the new chat's thread id; it can't be this chat.";
  if (!target || target.archived)
    return `No machine reports chat ${to} as a live chat. Open it in T3 on its machine, wait a minute, and try again.`;
  const { app } = found.record;
  const work = doc.work?.[to];
  if (target.app !== app || (work?.app && work.app !== app))
    return `That chat belongs to ${target.app === app ? work.app : (target.app ?? "no repo the hub knows")}, not ${app}. The new chat must be in the same repo.`;
  if (target.delegated || work?.role === "helper" || to === auditor)
    return "That chat is a helper or the auditor; the items need a chat of their own.";
  const other = recordOfChat(doc, to);
  if (other?.current) return `That chat is already the ${other.record.mode} of ${app}.`;
  if (hasOwnItems(doc.workItems?.[to]))
    return "That chat already has Work Items of its own. Move into a chat that has none.";
  const deploy = releasing(state) ?? releasing(doc.workItems?.[to]);
  if (deploy)
    return `A release is ${deploy.status} (deploy #${deploy.number}). Move the items once it has finished.`;
  if (busyElsewhere)
    return `Chat ${busyElsewhere} is running a release for this repo. Move the items once it has finished.`;
  return null;
}

const entriesNow = (doc) => {
  const entries = new Map();
  for (const section of SECTIONS)
    for (const [key, value] of Object.entries(doc[section] ?? {}))
      entries.set(`${section}\u0001${key}`, JSON.stringify(value ?? null));
  return entries;
};

/** Repoints every live reference outside the items and the record. */
function repoint(doc, from, to, environmentId, machines) {
  for (const entry of Object.values(doc.work ?? {})) if (entry?.parent === from) entry.parent = to;
  if (doc.work?.[from]?.next && !doc.work[to]?.next) doc.work[to].next = doc.work[from].next;
  for (const item of Object.values(doc.backlog ?? {}))
    if (item?.handedTo?.threadId === from) item.handedTo.threadId = to;
  for (const ticket of Object.values(doc.tickets ?? {}))
    if (ticket?.agent === from) ticket.agent = to;
  for (const decision of Object.values(doc.decisions ?? {}))
    if (decision?.threadId === from) decision.threadId = to;
  for (const finding of doc.accountability?.findings ?? [])
    if (finding?.chat === from) finding.chat = to;
  for (const person of Object.values(doc.people ?? {})) {
    const pins = person?.pins ?? [];
    if (pins.some((pin) => pin.threadId === to)) continue;
    for (const pin of pins)
      if (pin.threadId === from) Object.assign(pin, { threadId: to, environmentId });
  }
  if (doc.asksReminded?.[from]) {
    doc.asksReminded[to] = { ...doc.asksReminded[from], ...doc.asksReminded[to] };
    delete doc.asksReminded[from];
  }
  // These are kept by row: the row's key has the chat's id in it.
  for (const section of ROWS)
    for (const [key, value] of Object.entries(doc[section] ?? {})) {
      if (!key.includes(from)) continue;
      const next = key.replaceAll(from, to);
      doc[section][next] = value?.key === key ? { ...value, key: next } : value;
      delete doc[section][key];
    }
  const page = doc.projects?.[machines.app];
  if (page?.machine && page.machine === machines.before) page.machine = machines.after;
}

const open = (list, done) => list.filter((entry) => !done(entry)).length;

/** What moves, in counts only. */
function countsOf(before, from, entries) {
  const state = before.workItems[from];
  const asks = itemAsks(state);
  const changed = (section) => entries.filter((entry) => entry.section === section).length;
  return {
    items: state.items?.length ?? 0,
    openItems: open(state.items ?? [], (item) => item.status === "done"),
    comments: (state.items ?? []).reduce((sum, item) => sum + (item.comments?.length ?? 0), 0),
    waitingOnRigo: asks.length,
    releases: state.batches?.length ?? 0,
    deploys: state.deploys?.length ?? 0,
    history: state.activity?.length ?? 0,
    agentAsks: state.generalAsks?.comments?.length ?? 0,
    replyQuestions: state.chatAsks?.length ?? 0,
    messagesWaiting: (state.phoneWakes?.length ?? 0) + (state.wake ? 1 : 0),
    helpers: Object.values(before.work ?? {}).filter((entry) => entry?.parent === from).length,
    backlog: changed("backlog"),
    tickets: changed("tickets"),
    findings: (before.accountability?.findings ?? []).filter((f) => f?.chat === from).length,
    snoozesAndReminders: entries.filter(
      (entry) => ROWS.includes(entry.section) && entry.before !== null,
    ).length,
  };
}

/** The items' content compared before and after, without read marks and the hub's own wake lines. */
function contentOf(state) {
  const clean = (item) =>
    Object.fromEntries(Object.entries(item ?? {}).filter(([key]) => !READ_MARKS.has(key)));
  return JSON.stringify(
    CONTENT.map((field) => {
      const value = state?.[field];
      if (field === "items") return (value ?? []).map(clean);
      if (field === "generalAsks") return value ? clean(value) : null;
      if (field === "activity")
        return (value ?? []).filter((entry) => !(entry.by === "hub" && entry.op === "wake"));
      return value ?? null;
    }),
  );
}

/**
 * Moves `from`'s items to `to` on `doc`, in place: { counts, backup, ... } or { error } with the
 * doc untouched. `backup` holds every entry it changed, before and after. Throws, so the caller's
 * save is dropped, if anything the items held didn't arrive as it was.
 */
export function moveItems(
  doc,
  { from: asked, to, target, busyElsewhere = null, auditor = null, id, by },
  at,
) {
  // A link to a chat the items already left means the chat that has them now.
  const from = currentChat(doc, asked);
  if (from === to && asked !== to) return { already: true, from: asked, to };
  const error = moveError(doc, { from, to, target, busyElsewhere, auditor });
  if (error) return { error };
  const before = copy({ ...doc });
  const entriesBefore = entriesNow(doc);
  const { record: old } = recordOfChat(doc, from);
  const result = updateRecord(
    doc,
    old.app,
    old.mode,
    {
      chat: { threadId: to, environmentId: target.environmentId },
      ...(target.machine ? { machine: target.machine } : {}),
    },
    at,
    { keepWaiting: true },
  );
  if (result.error) throw new Error(result.error);
  const record = doc.records[old.id];
  record.move = { id, from, to, at, by };
  record.pastChats = record.pastChats.map((past) =>
    past.threadId === from ? { ...past, move: id } : past,
  );
  const state = doc.workItems[to];
  // An action waiting on Rigo's Allow runs as the chat that asked: the dev thread, still.
  for (const ask of state.chatAsks ?? []) if (ask.pending?.actor === from) ask.pending.actor = to;
  repoint(doc, from, to, target.environmentId, {
    app: old.app,
    before: old.machine,
    after: record.machine,
  });
  const sent = copy(before.workItems[from]);
  for (const ask of sent.chatAsks ?? []) if (ask.pending?.actor === from) ask.pending.actor = to;
  if (contentOf(sent) !== contentOf(state) || doc.workItems[from])
    throw new Error("The moved Work Items don't match the original; nothing was saved.");
  const entriesAfter = entriesNow(doc);
  const entries = [];
  for (const key of new Set([...entriesBefore.keys(), ...entriesAfter.keys()])) {
    const was = entriesBefore.get(key) ?? null;
    const now = entriesAfter.get(key) ?? null;
    if (was === now) continue;
    const [section, name] = key.split("\u0001");
    const parse = (value) => (value === null ? null : JSON.parse(value));
    entries.push({ section, key: name, before: parse(was), after: parse(now) });
  }
  return {
    from,
    to,
    app: record.app,
    record: record.id,
    machine: { from: old.machine, to: record.machine },
    testAddress: record.test?.tailscaleUrl ?? null,
    nextNumber: state.nextNumber,
    counts: countsOf(before, from, entries),
    backup: { id, from, to, record: record.id, at, by, entries },
  };
}

/** The last move this chat's record made into it, for the undo, or null. */
export const lastMoveTo = (doc, threadId) => {
  const move = recordOfChat(doc, threadId)?.record.move ?? null;
  return move && move.to === currentChat(doc, threadId) ? move : null;
};

/** `now` with the move's own changes taken back; what changed since for other reasons stays. */
function takeBack(now, before, after) {
  if (NodeUtil.isDeepStrictEqual(now, after)) return copy(before);
  if (Array.isArray(now) && Array.isArray(before) && Array.isArray(after)) {
    const byId = (list) => new Map(list.map((entry) => [entry?.id ?? entry?.threadId, entry]));
    const was = byId(before);
    // A pin has no id of its own: it is found by where it stood.
    const moved = new Map(after.map((entry, index) => [entry?.id ?? entry?.threadId, index]));
    return now.map((entry) => {
      const key = entry?.id ?? entry?.threadId;
      if (key === undefined || !moved.has(key)) return entry;
      const index = moved.get(key);
      return takeBack(entry, was.get(key) ?? before[index], after[index]);
    });
  }
  if (!isObject(now) || !isObject(before) || !isObject(after)) return now;
  const next = {};
  for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
    const value =
      key in now || key in after ? takeBack(now[key], before[key], after[key]) : copy(before[key]);
    if (value !== undefined) next[key] = value;
  }
  return next;
}

/** The items as they were, plus the messages that reached the new chat since and still wait. */
function itemsBack(now, before, after, at) {
  const state = copy(before);
  const known = new Set((after?.phoneWakes ?? []).map((wake) => wake.id));
  const since = (now?.phoneWakes ?? []).filter((wake) => !known.has(wake.id));
  if (state.phoneWakes || since.length > 0)
    state.phoneWakes = sendOn([...(state.phoneWakes ?? []), ...copy(since)], at);
  // A wake planned since takes the single slot; a change wake from before waits in the list.
  if (now?.wake && now.wake.id !== after?.wake?.id && state.wake?.kind === "changes")
    state.phoneWakes = [...(state.phoneWakes ?? []), ...sendOn([state.wake], at)];
  // One that came through the move and is still here, or was collected, goes back as it was.
  const wake = now?.wake && now.wake.id !== after?.wake?.id ? now.wake : state.wake;
  if (wake) [state.wake] = sendOn([copy(wake)], at);
  if (since.length > 0 || now?.wake) state.phoneWakes = keepWakes(state.phoneWakes);
  return state;
}

/** The new chat's own state as it was, without the messages it has collected since. */
function stillWaiting(before, now) {
  const state = copy(before);
  const waiting = new Set([...(now?.phoneWakes ?? []), now?.wake].map((wake) => wake?.id));
  if (state.phoneWakes) state.phoneWakes = state.phoneWakes.filter((wake) => waiting.has(wake.id));
  if (state.wake && !waiting.has(state.wake.id)) delete state.wake;
  return state;
}

/** Points at the old chat again what was handed to the new one after the move. */
function repointSince(doc, from, to, since) {
  const later = (at) => String(at ?? "") >= since;
  for (const entry of Object.values(doc.work ?? {}))
    if (entry?.parent === to && later(entry.updatedAt)) entry.parent = from;
  for (const item of Object.values(doc.backlog ?? {}))
    for (const field of ["queuedFor", "handedTo"])
      if (item?.[field]?.threadId === to && later(item[field].at)) item[field].threadId = from;
}

/**
 * Puts the items back where they were, in place on `doc`: { from, to, ... } or { error } with the
 * doc untouched. Refused once anything new was written in the new chat or the record moved again.
 */
export function undoMove(doc, backup, at) {
  const { from, to } = backup;
  const record = doc.records?.[backup.record];
  if (record?.move?.id !== backup.id || record.chat?.threadId !== to)
    return { error: "The record has moved again since; there is nothing to undo here." };
  const saved = (section, key) =>
    backup.entries.find((entry) => entry.section === section && entry.key === key);
  const moved = saved("workItems", to);
  const original = saved("workItems", from);
  if (doc.workItems?.[from]) return { error: "The old chat has Work Items of its own now." };
  const state = doc.workItems?.[to];
  if (releasing(state)) return { error: "A release is under way; the move can't be undone now." };
  if (!moved || !original || contentOf(state) !== contentOf(moved.after))
    return {
      error:
        "Something new was written in the new chat since the move, so undoing would lose it. To go back, move the items to the old chat with items move.",
    };
  doc.workItems[from] = itemsBack(state, original.before, moved.after, at);
  if (moved.before === null) delete doc.workItems[to];
  else doc.workItems[to] = stillWaiting(moved.before, state);
  for (const { section, key, before, after } of backup.entries) {
    if (section === "workItems") continue;
    doc[section] ??= {};
    // A row goes back under its old key as it is now; one cleared since stays cleared.
    if (after === null && (ROWS.includes(section) || section === "asksReminded")) {
      const name = key.replaceAll(from, to);
      const row = doc[section][name];
      if (row === undefined) continue;
      doc[section][key] = takeBack(row, before, saved(section, name)?.after ?? row);
      delete doc[section][name];
      continue;
    }
    const now = doc[section][key];
    // An entry deleted since stays deleted.
    if (now === undefined && after !== null) continue;
    // An entry the move made keeps only what was added to it since.
    const base = before === null && isObject(now) ? {} : before;
    const value = now === undefined ? copy(before) : takeBack(now, base, after);
    if (!value || (before === null && Object.keys(value).length === 0)) delete doc[section][key];
    else doc[section][key] = value;
  }
  repointSince(doc, from, to, backup.at);
  doc.records[backup.record].updatedAt = at;
  return { from: to, to: from, app: record.app, record: record.id, undone: backup.id };
}
