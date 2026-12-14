// A Deploy press deploys the batch it names (else the newest waiting one, never an older one), and
// an approved batch whose items all went out in a later batch closes as "superseded".

/** The later used batch that carried every one of `batch`'s items, or null. */
export function supersededBy(state, batch) {
  if (batch?.status !== "approved" || batch.deploy || !(batch.items ?? []).length) return null;
  const later = (state?.batches ?? []).filter(
    (entry) => entry.status === "used" && entry.number > batch.number,
  );
  const shipped = new Set(later.flatMap((entry) => entry.items ?? []));
  if (!batch.items.every((n) => shipped.has(n))) return null;
  return later.findLast((entry) => (entry.items ?? []).some((n) => batch.items.includes(n)));
}

/** Close every approved, unbound batch whose items all went out in a later batch. */
export function supersedeStale(state, { at, who }) {
  const closed = [];
  for (const batch of state?.batches ?? []) {
    const by = supersededBy(state, batch);
    if (!by) continue;
    batch.status = "superseded";
    batch.supersededBy = by.id;
    batch.log = [
      ...(batch.log ?? []),
      { at, by: who, what: "superseded", note: `its items went out in batch #${by.number}` },
    ].slice(-20);
    closed.push(batch);
  }
  return closed;
}

/** The batch a press or deploy names, by id, number or "#number". */
export function namedBatch(state, batchId) {
  if (batchId === undefined || batchId === null || batchId === "") return null;
  const key = String(batchId).replace(/^#/, "");
  return (state?.batches ?? []).find((b) => b.id === key || String(b.number) === key) ?? null;
}
