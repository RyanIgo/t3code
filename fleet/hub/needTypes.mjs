// Every Needs you entry has a type, and post-release entries wait for the live deploy.
// Behind release flag 87d92b07bf36: on a preview hub, and on live once a release batch turns it
// on. HUB_NEED_TYPES=on|off overrides (tests). With it off, nothing here changes what Rigo sees.

export const FLAG = "87d92b07bf36";

/** The four types. No default action or deadline: each waits for Rigo's answer. */
export const NEED_TYPES = ["blocking", "question", "pre-release", "post-release"];

// The Needs you order (Rigo decided, 2026-12-14): by type first, in this order; change
// this one line to reorder. Only these four: "ready for review" is its own queue, not a type.
export const NEED_ORDER = ["blocking", "question", "pre-release", "post-release"];
// Within each type, what the repo's developer and maintenance agents raised comes first.
export const FIRST_ROLES = ["developer", "maintenance"];

/** Whether the types are on: always on a preview hub; on live once a batch turned the flag on. */
export function needTypesOn({ environment, flags, override } = {}) {
  if (override === "on") return true;
  if (override === "off") return false;
  if (environment === "preview") return true;
  const stage = flags?.flags?.[FLAG]?.stage;
  return stage === "everyone" || stage === "me";
}

const clip = (text, max) => {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? flat.slice(0, max) : flat;
};

/**
 * The type and its why / recommendation for a new block or question, or { error }. `fallback`
 * is the type an old entry without one is read as; with the flag on a new one must say its type.
 * `item` false: not about one item (Agent asks, a chat's question), so it can't wait for a deploy.
 */
export function needFields(body, { on, item = true } = {}) {
  if (!on) return {};
  const type = body?.type;
  if (type === undefined || type === null || type === "")
    return {
      error: `Say what kind of ask this is: --type ${NEED_TYPES.join("|")} (blocking: you can't go on; question: a choice; pre-release: approve or acknowledge before it ships; post-release: test once it's live).`,
    };
  if (!NEED_TYPES.includes(type)) return { error: `type is one of ${NEED_TYPES.join(", ")}` };
  if (type === "post-release" && !item)
    return {
      error:
        "A post-release ask waits for its item's deploy: put it on the item (items ask <#n> …), not on Agent asks.",
    };
  const fields = { type };
  const why = clip(body.why, 300);
  const rec = clip(body.rec, 200);
  if (why) fields.why = why;
  if (rec) fields.rec = rec;
  return fields;
}

/** The type an entry is read as: its own, else what its source maps to (old data keeps loading). */
export function typeOf(entry, fallback) {
  return NEED_TYPES.includes(entry?.type) ? entry.type : fallback;
}

/**
 * Whether an item's deploy is confirmed live: the newest release batch carrying it (declined or
 * withdrawn ones aside) finished its deploy. A post-release entry stays off Needs you until then.
 */
export function itemLive(state, item) {
  const carrying = (state?.batches ?? []).filter(
    (batch) =>
      (batch.items ?? []).includes(item?.number) &&
      batch.status !== "declined" &&
      batch.status !== "withdrawn",
  );
  return carrying.at(-1)?.status === "used";
}

/** Needs you order with the types on: type, then developer/maintenance first, urgent, newest. */
export function byNeedOrder(a, b) {
  const rank = (need) => {
    const at = NEED_ORDER.indexOf(need.type);
    return at === -1 ? NEED_ORDER.length : at;
  };
  const first = (need) => (FIRST_ROLES.includes(need.role) ? 0 : 1);
  return (
    rank(a) - rank(b) ||
    first(a) - first(b) ||
    Number(b.urgent) - Number(a.urgent) ||
    String(b.at).localeCompare(String(a.at))
  );
}
