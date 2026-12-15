/**
 * Fleet fork: the hub page's Work Items read. It asks for the list lean (finished items
 * without their history, except the ones open here), and once it holds a read, only what changed
 * since (the hub's itemsDelta.mjs). The answer's changes are merged into the last whole body.
 */

type Body = Record<string, unknown>;

/** The read's address: lean, the items open here whole, and the read it already has. */
export function pageReadQuery(input: {
  readonly full: ReadonlySet<string>;
  readonly since: string | null;
}): string {
  const params = new URLSearchParams({ lean: "1" });
  if (input.full.size > 0) params.set("full", [...input.full].toSorted().join(","));
  if (input.since !== null) params.set("since", input.since);
  return `?${params.toString()}`;
}

/** Whether the hub answered only the changes (`delta: true`). */
export const isDelta = (body: unknown): boolean =>
  typeof body === "object" && body !== null && (body as Body).delta === true;

/**
 * The whole body after `delta`: its changed parts replace `base`'s, list parts it patched are
 * rebuilt from `base`'s entries, its items replace theirs (by id), in `itemIds` order when the
 * order changed, and `dropped` parts go. Null when the two don't fit (an item or entry `base`
 * doesn't hold), so the caller reads whole again.
 */
export function mergeItemsDelta(base: Body, delta: Body): Body | null {
  const {
    delta: _delta,
    since: _since,
    itemIds,
    dropped,
    patches,
    items,
    ...parts
  } = delta as Body & { itemIds?: unknown; dropped?: unknown; patches?: unknown; items?: unknown };
  if (!Array.isArray(items)) return null;
  const baseItems = Array.isArray(base.items) ? base.items : [];
  const idOf = (item: unknown) => String((item as Body | null)?.id);
  const known = new Map<string, unknown>();
  for (const item of baseItems) known.set(idOf(item), item);
  for (const item of items) {
    // Without a new order every changed item must already be in the list.
    if (itemIds === undefined && !known.has(idOf(item))) return null;
    known.set(idOf(item), item);
  }
  const order = itemIds === undefined ? baseItems.map(idOf) : itemIds;
  if (!Array.isArray(order)) return null;
  const merged: unknown[] = [];
  for (const id of order) {
    const item = known.get(String(id));
    if (item === undefined) return null;
    merged.push(item);
  }
  const next: Body = { ...base, ...parts, items: merged };
  for (const [key, runs] of Object.entries((patches ?? {}) as Record<string, unknown>)) {
    const rebuilt = applyListPatch(base[key], runs);
    if (rebuilt === null) return null;
    next[key] = rebuilt;
  }
  for (const key of Array.isArray(dropped) ? dropped : []) delete next[String(key)];
  return next;
}

/** A list part from the earlier read's entries (`[from, count]` runs) and new ones (`{v}`). */
function applyListPatch(before: unknown, runs: unknown): unknown[] | null {
  if (!Array.isArray(before) || !Array.isArray(runs)) return null;
  const out: unknown[] = [];
  for (const run of runs) {
    if (Array.isArray(run)) {
      const [from, count] = run as [unknown, unknown];
      if (typeof from !== "number" || typeof count !== "number") return null;
      if (from < 0 || count < 1 || from + count > before.length) return null;
      out.push(...before.slice(from, from + count));
    } else if (typeof run === "object" && run !== null && "v" in run) {
      out.push((run as { v: unknown }).v);
    } else return null;
  }
  return out;
}
