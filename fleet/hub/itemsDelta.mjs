// The hub page's Work Items read, only when it asks (?lean=1[&full=<ids>][&since=<etag>]); desk.mjs
// and older web builds ask for neither and get the whole list. Lean: finished items without their
// history, except items open on the page (full). Since: only what changed after that read; a
// read the hub no longer remembers (a restart) answers whole.

import * as NodeCrypto from "node:crypto";

/** Reads remembered per chat (a few tabs, each with its own open items). */
const READS_PER_CHAT = 6;
/** Chats remembered; the oldest is forgotten first. */
const CHATS = 64;

const hashOf = (/** @type {string} */ text) =>
  NodeCrypto.createHash("sha1").update(text).digest("base64url").slice(0, 16);

/** A comment a screen still reads on a finished item (see the file's header). */
function stillRead(item, comment, results) {
  if (comment.withdrawnAt) return false;
  if (comment.kind === "question") return !comment.answer && !comment.withDev;
  if (comment.kind === "test") return !results.has(comment.id);
  if (comment.kind === "review") return !comment.doneAt;
  return false;
}

/** The agent's posts Rigo hasn't seen (the list row's reply count). */
const unseenReply = (item, comment) =>
  comment.by === "agent" && String(comment.at ?? "") > String(item.rigoSeenAt ?? "");

/** A finished item without its history; `hiddenComments` says how many were left out. */
export function leanItem(item) {
  const comments = Array.isArray(item.comments) ? item.comments : [];
  const results = new Set(
    comments.filter((c) => c.kind === "result" && c.testId).map((c) => c.testId),
  );
  const kept = comments.filter((comment) => stillRead(item, comment, results));
  if (kept.length === comments.length) return item;
  const replies = comments.filter(
    (comment) => !kept.includes(comment) && unseenReply(item, comment),
  ).length;
  return {
    ...item,
    comments: kept,
    hiddenComments: comments.length - kept.length,
    ...(replies > 0 ? { hiddenReplies: replies } : {}),
  };
}

/** The list with finished items lean, except the ones named in `full` (item ids). */
export function leanView(body, full) {
  if (!Array.isArray(body.items)) return body;
  return {
    ...body,
    items: body.items.map((item) =>
      item.status === "done" && !full.has(String(item.id)) ? leanItem(item) : item,
    ),
  };
}

/** What `?full=` names: up to 50 item ids. */
export function fullIds(raw) {
  return new Set(
    String(raw ?? "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => /^[\w-]{1,40}$/.test(id))
      .slice(0, 50),
  );
}

/**
 * Each top-level part's and each item's hash, to compare a later read against; for a list part
 * (the activity log, batches) each entry's too, and the items' order.
 */
export function viewHashes(body) {
  const parts = new Map();
  const items = new Map();
  const lists = new Map();
  for (const [key, value] of Object.entries(body)) {
    if (key === "items") continue;
    if (Array.isArray(value)) {
      const entries = value.map((entry) => hashOf(JSON.stringify(entry ?? null)));
      lists.set(key, entries);
      parts.set(key, hashOf(entries.join(",")));
    } else parts.set(key, hashOf(JSON.stringify(value ?? null)));
  }
  const list = Array.isArray(body.items) ? body.items : [];
  for (const item of list) items.set(String(item.id), hashOf(JSON.stringify(item)));
  return { parts, items, lists, order: hashOf(list.map((item) => String(item.id)).join(",")) };
}

/**
 * A changed list part as runs of the earlier read's entries (`[from, count]`) and new entries
 * (`{v: entry}`), or null when too little of it is reused to be worth it.
 */
export function listPatch(value, now, before) {
  const at = new Map();
  before.forEach((hash, index) => {
    if (!at.has(hash)) at.set(hash, index);
  });
  const segments = [];
  let reused = 0;
  value.forEach((entry, index) => {
    const from = at.get(now[index]);
    if (from === undefined) return void segments.push({ v: entry });
    reused += 1;
    const last = segments.at(-1);
    if (Array.isArray(last) && last[0] + last[1] === from) last[1] += 1;
    else segments.push([from, 1]);
  });
  return reused * 2 >= value.length && reused > 0 ? segments : null;
}

/**
 * Only what changed since `before` (an earlier read's hashes): `{delta: true, since, ...changed
 * parts, patches: {part: runs} for list parts mostly kept, items: changed or new items, itemIds:
 * every item in order (only when the order changed), dropped: parts gone}`.
 */
export function deltaOf(body, now, before, since) {
  const delta = { delta: true, since };
  const patches = {};
  for (const [key, hash] of now.parts) {
    if (before.parts.get(key) === hash) continue;
    const patch =
      now.lists.has(key) && before.lists?.has(key)
        ? listPatch(body[key], now.lists.get(key), before.lists.get(key))
        : null;
    if (patch) patches[key] = patch;
    else delta[key] = body[key];
  }
  if (Object.keys(patches).length > 0) delta.patches = patches;
  const dropped = [...before.parts.keys()].filter((key) => !now.parts.has(key));
  if (dropped.length > 0) delta.dropped = dropped;
  const items = Array.isArray(body.items) ? body.items : [];
  delta.items = items.filter(
    (item) => before.items.get(String(item.id)) !== now.items.get(String(item.id)),
  );
  if (before.order !== now.order) delta.itemIds = items.map((item) => String(item.id));
  return delta;
}

/** The reads the hub remembers, by chat and ETag (in memory; a restart answers whole once). */
export function createReadMemory({ perChat = READS_PER_CHAT, chats = CHATS } = {}) {
  /** @type {Map<string, Map<string, ReturnType<typeof viewHashes>>>} */
  const byChat = new Map();
  return {
    get(chat, etag) {
      return byChat.get(chat)?.get(etag) ?? null;
    },
    put(chat, etag, hashes) {
      let reads = byChat.get(chat);
      if (reads) byChat.delete(chat);
      reads ??= new Map();
      byChat.set(chat, reads);
      reads.delete(etag);
      reads.set(etag, hashes);
      while (reads.size > perChat) reads.delete(reads.keys().next().value);
      while (byChat.size > chats) byChat.delete(byChat.keys().next().value);
    },
  };
}

/**
 * The page's read: the body (lean, unless `lean` is off), its ETag, and what to send: 304 when the
 * page has it already, only the changes when the hub remembers the page's last read, else whole.
 */
export function pageRead({ body, chat, params, ifNoneMatch, memory, etagOf }) {
  const view = params.get("lean") === "1" ? leanView(body, fullIds(params.get("full"))) : body;
  const payload = JSON.stringify(view);
  const etag = etagOf(payload);
  if (ifNoneMatch === etag) return { status: 304, etag };
  const now = viewHashes(view);
  const since = params.get("since");
  const before = since ? memory.get(chat, since) : null;
  memory.put(chat, etag, now);
  if (!before || since === etag) return { status: 200, etag, payload };
  return { status: 200, etag, payload: JSON.stringify(deltaOf(view, now, before, since)) };
}
