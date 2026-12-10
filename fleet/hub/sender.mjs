// Fleet hub (#86): every machine reaches the hub as Rigo's one Tailscale login, so the desk also
// sends the chat T3 runs it in (x-t3-thread); a write naming another chat is refused. A chat that
// forges its T3 environment still gets through until per-chat tokens (#88). Pure.

import { actorOf } from "./activity.mjs";

const THREAD_ID = /^[\w:%.-]{8,200}$/;

/** The chat T3 ran the desk command in, from the request's x-t3-thread header; null when absent. */
export function senderOf(headers) {
  const raw = headers?.["x-t3-thread"];
  const value = typeof raw === "string" ? raw.trim() : "";
  return THREAD_ID.test(value) ? value : null;
}

/**
 * The chats the hub knows as helpers of dev thread `owner`: its child and delegated chats on the
 * machines, chats whose desk role names it as parent, its items' helper chats, its batches'
 * release helpers, and any other chat that checked in on its items.
 */
export function knownHelpers({ owner, state, work, threads }) {
  const helpers = new Set();
  for (const [id, thread] of threads ?? []) {
    const parent = thread?.lineage?.parentThreadId ?? thread?.delegatedFrom?.threadId ?? null;
    if (parent === owner) helpers.add(id);
  }
  for (const [id, entry] of Object.entries(work ?? {}))
    if (entry?.role === "helper" && entry.parent === owner) helpers.add(id);
  for (const item of state?.items ?? []) {
    if (item?.helper?.thread) helpers.add(item.helper.thread);
    for (const past of item?.pastHelpers ?? []) if (past?.thread) helpers.add(past.thread);
  }
  for (const batch of state?.batches ?? [])
    if (batch?.releaseHelper?.thread) helpers.add(batch.releaseHelper.thread);
  for (const entry of state?.activity ?? []) {
    const actor = entry?.stamp?.chat ?? entry?.actor ?? null;
    if (actor) helpers.add(actor);
  }
  helpers.delete(owner);
  return helpers;
}

/**
 * Why a write to dev thread `owner`'s Work Items is refused, or null. `sender` is the chat T3
 * ran the command in (senderOf), `body.actor` the chat the write names.
 */
export function senderError({ sender, body, owner, helpers }) {
  const actor = actorOf(body);
  const name = (id) =>
    helpers.has(id) ? `chat ${id}, a helper of this dev thread,` : `chat ${id}`;
  if (sender && actor && sender !== actor)
    return actor === owner && helpers.has(sender)
      ? `Refused: ${name(sender)} can't act as the dev thread. Send it as yourself.`
      : `Refused: this came from ${name(sender)} but names chat ${actor}. A chat acts only as itself.`;
  const from = sender ?? actor;
  if (body?.op === "release-hand" && from && from !== owner)
    return `Refused: only the dev thread hands its batch to a release helper; ${name(from)} can't.`;
  return null;
}

/** The body as the hub applies it: a write that names no chat is the sending chat's, not the dev thread's. */
export function withSender(body, sender) {
  if (!sender || actorOf(body) || body === null || typeof body !== "object") return body;
  return { ...body, actor: sender };
}
