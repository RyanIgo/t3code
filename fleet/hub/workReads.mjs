// GET /fleet/work/:thread, a chat's own work entry (and its parent's role and app), so
// desk.mjs reads what one command needs instead of the whole notes document. Pure: the hub
// passes the document and who is asking.

/**
 * Why `sender` may not read `thread`'s entry, or null. Rigo reads any; with the who-may rules on,
 * a chat reads only its own (its parent's role and app come with it).
 */
export function workReadError({ thread, sender, rigo = false, rules = true }) {
  if (rigo || !rules) return null;
  if (thread !== sender) return `Refused: a chat reads only its own entry, not ${thread}'s.`;
  return null;
}

/** `{ thread, work, parent }`: the chat's entry (or null) and its parent's role and app (or null). */
export function workReadView(doc, thread) {
  const work = doc?.work?.[thread] ?? null;
  const parentId = typeof work?.parent === "string" ? work.parent : null;
  const lead = parentId ? doc.work?.[parentId] : null;
  return {
    thread,
    work,
    parent: lead ? { thread: parentId, role: lead.role ?? null, app: lead.app ?? null } : null,
  };
}
