// Postgres plan §2, P5: a chat's small actions on its own `work` entry, in place of a
// whole-notes PUT. The checks are notesWriteError + retiredAskError, made on the action instead of
// on a before/after diff: a chat sets only its own role (never auditor), the "waiting on you" line
// is retired, and a question for Rigo goes on his list, not on the chat's card.

import { ASK_INSTEAD } from "./oneAsk.mjs";

/** Desk roles a chat may give itself here (repo roles go through the repo page's agents route). */
const WORK_ROLES = [
  "helper",
  "frontend",
  "developer",
  "maintenance",
  "support",
  "project",
  "monitoring",
  "auditor",
];
/** The chat card's fields `set` changes: `on` (what it works on), `waiting`, `ask` (clear only). */
const WORK_FIELDS = ["on", "waiting", "ask"];
const THREAD_ID = /^[\w:%.-]{8,200}$/;
const APP = /^[\w .&()+/-]{1,80}$/;

/** The action, checked for shape: `{ action }` or `{ error }` (400). */
export function parseWorkAction(body) {
  if (!body || typeof body !== "object") return { error: "expected a JSON object with op" };
  if (body.op === "role") {
    if (!WORK_ROLES.includes(body.role))
      return { error: `role must be one of ${WORK_ROLES.join(", ")}` };
    if (body.app != null && (typeof body.app !== "string" || !APP.test(body.app)))
      return { error: "app must be a repo page's name" };
    if (body.parent != null && (typeof body.parent !== "string" || !THREAD_ID.test(body.parent)))
      return { error: "parent must be a chat's thread id" };
    return {
      action: { op: "role", role: body.role, app: body.app ?? null, parent: body.parent ?? null },
    };
  }
  if (body.op === "set") {
    if (!WORK_FIELDS.includes(body.field))
      return { error: `field must be one of ${WORK_FIELDS.join(", ")}` };
    if (body.value != null && typeof body.value !== "string")
      return { error: "value must be text or null" };
    const value = body.value?.trim() ? body.value.trim().slice(0, 200) : null;
    return { action: { op: "set", field: body.field, value } };
  }
  return { error: "op must be role or set" };
}

/**
 * Why an agent's action on chat `thread`'s work entry is refused (403), or null. `sender` is the
 * chat that sent it (its token already checked); `rules` is #93's who-may switch (HUB_WHO_MAY).
 * Rigo's signed-in page is never refused.
 */
export function workActionError(action, { thread, sender, rigo = false, rules = true }) {
  if (rigo) return null;
  if (rules) {
    if (action.op === "role" && action.role === "auditor")
      return "Refused: Rigo sets the auditor on the hub. Ask with desk.mjs role auditor.";
    if (thread !== sender) return `Refused: a chat changes only its own entry, not ${thread}'s.`;
  }
  if (action.op === "set" && action.field === "waiting" && action.value)
    return `Refused: the chat's "waiting on you" line is retired.\n${ASK_INSTEAD}`;
  if (action.op === "set" && action.field === "ask" && action.value)
    return `Refused: a question for Rigo goes on his list, not on the chat's card.\n${ASK_INSTEAD}`;
  return null;
}

/** Applies a checked action to `doc.work[thread]` in place, as desk.mjs's whole-notes save did. */
export function applyWorkAction(doc, thread, action, at) {
  doc.work ??= {};
  if (action.op === "role") {
    const current = doc.work[thread] ?? { items: [], next: null };
    doc.work[thread] = {
      ...current,
      role: action.role,
      ...(action.app ? { app: action.app } : {}),
      ...(action.parent ? { parent: action.parent } : {}),
      updatedAt: at,
    };
  } else {
    const next = { ...(doc.work[thread] ?? { items: [] }), updatedAt: at };
    if (action.field === "waiting") next.waitingOnRigo = action.value;
    else next[action.field] = action.value;
    doc.work[thread] = next;
  }
  return doc.work[thread];
}
