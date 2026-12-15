// @ts-check
// The drift check (POSTGRES-PLAN.md section 4): the document composed from Postgres against the
// SQLite one, entry by entry in canonical JSON. Ids name entries ("section/key"), never contents.
import { entriesOf } from "./hubRows.mjs";
import { loadDocument } from "./pgStore.mjs";

/** @typedef {import("./hubRows.mjs").Json} Json */

/** How two documents differ: entries compared, how many differ, and which. */
export function compareDocuments(/** @type {Json} */ postgres, /** @type {Json} */ sqlite) {
  const ours = entriesOf(postgres);
  const theirs = entriesOf(sqlite);
  const ids = [...new Set([...ours.keys(), ...theirs.keys()])].sort();
  const drift = ids
    .filter((id) => ours.get(id) !== theirs.get(id))
    .map((id) => id.replace("\u0001", "/"));
  return { entries: ids.length, drift: drift.length, ids: drift };
}

/**
 * Composes the document from Postgres and compares it with SQLite's (`notes.read().document`,
 * as text or parsed). An empty SQLite store compares as an empty document.
 * @param {{ pool: import("./pgStore.mjs").Pool, sqliteDocument: string | Json | null }} input
 */
export async function storeCheck({ pool, sqliteDocument }) {
  const { doc } = await loadDocument(pool);
  const sqlite =
    typeof sqliteDocument === "string" ? JSON.parse(sqliteDocument) : (sqliteDocument ?? {});
  return compareDocuments(doc, sqlite);
}
