// @ts-check
// The notes document as Postgres rows and back (POSTGRES-PLAN.md section 1): every section but
// workItems as hub_entries rows; each workItems chat as a chats row, its items (and its Agent asks
// item) as work_items rows, their comments as item_comments rows. Pure: no database here.
// Table names come from hubSchema.mjs; the column names the codec writes are in C and the maps below.

import { TABLES as SCHEMA } from "./hubSchema.mjs";

/** @typedef {Record<string, unknown>} Json */
/** @typedef {Record<string, unknown>} Row */
/** @typedef {"entries" | "chats" | "workItems" | "comments"} Table */
/** @typedef {{ entries: Row[], chats: Row[], workItems: Row[], comments: Row[] }} Rows */
/** @typedef {{ upserts: Rows, deletes: Rows }} RowDiff */

/** The rows tables: names from hubSchema.mjs (one place), with each table's key and JSON columns. */
export const TABLES = Object.freeze({
  entries: { name: SCHEMA.entries.name, key: ["section", "key"], json: ["value"] },
  chats: { name: SCHEMA.chats.name, key: ["thread_id"], json: ["state"] },
  workItems: { name: SCHEMA.workItems.name, key: ["thread_id", "item_id"], json: ["body"] },
  comments: {
    name: SCHEMA.itemComments.name,
    key: ["thread_id", "item_id", "comment_id"],
    json: ["body"],
  },
});
const C = Object.freeze({
  section: "section",
  key: "key",
  value: "value",
  thread: "thread_id",
  state: "state",
  item: "item_id",
  position: "position",
  body: "body",
  comment: "comment_id",
  kind: "kind",
  at: "at",
  by: "by",
});
/** Chat fields copied to their own columns (the state JSON stays the source of truth). */
const CHAT_COLUMNS = Object.freeze({
  app: "app",
  mode: "mode",
  record: "record",
  chatTitle: "chat_title",
});
/** Item fields copied to their own columns (the body JSON stays the source of truth). */
const ITEM_COLUMNS = Object.freeze({
  number: "number",
  status: "status",
  kind: "kind",
  type: "type",
  title: "title",
});
/** The section held in chats / work_items / item_comments instead of hub_entries. */
const WORK_ITEMS = "workItems";
/** The chat's Agent asks item sits at this position. */
const GENERAL_POSITION = -1;
/** Set in a JSON column when the array the rows carry was absent (so absent and [] stay apart). */
const ABSENT = (/** @type {string} */ field) => `$rows:no-${field}`;

const TABLE_NAMES = /** @type {Table[]} */ (Object.keys(TABLES));

/** @param {unknown} value @returns {value is Json} */
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (/** @type {unknown} */ value) => (typeof value === "string" ? value : null);
const integer = (/** @type {unknown} */ value) => (Number.isInteger(value) ? Number(value) : null);
const time = (/** @type {unknown} */ value) =>
  typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;

/** JSON with object keys sorted, so the same value always compares equal (as notesDb). */
export function canonical(/** @type {unknown} */ value) {
  return JSON.stringify(value, (_key, inner) =>
    isObject(inner)
      ? Object.fromEntries(
          Object.keys(inner)
            .sort()
            .map((key) => [key, inner[key]]),
        )
      : inner,
  );
}

/** A copy of `object` without `field`, marking it absent when it wasn't an array to lift out. */
function lift(
  /** @type {Json} */ object,
  /** @type {string} */ field,
  /** @type {(v: unknown) => boolean} */ lifted,
) {
  const { [field]: value, ...rest } = object;
  if (lifted(value)) return { rest, value };
  if (value === undefined) return { rest: { ...rest, [ABSENT(field)]: true }, value: undefined };
  return { rest: { ...rest, [field]: value }, value: undefined };
}
/** The inverse of lift: put `value` back as `field` unless it was absent or kept in place. */
function unlift(
  /** @type {Json} */ object,
  /** @type {string} */ field,
  /** @type {unknown} */ value,
) {
  const out = { ...object };
  if (out[ABSENT(field)] === true) {
    delete out[ABSENT(field)];
    return out;
  }
  if (field in out) return out;
  if (value !== undefined) out[field] = value;
  return out;
}

const needId = (/** @type {unknown} */ id, /** @type {string} */ what) => {
  if (typeof id !== "string" || id === "") throw new Error(`${what} has no id`);
  return id;
};

/**
 * A document as notesDb entries: "section\u0001key" -> canonical JSON. An object section is a
 * marker ("{}" under key "") plus one entry per key; any other value is its marker alone.
 */
export function entriesOf(/** @type {Json} */ doc) {
  /** @type {Map<string, string>} */
  const entries = new Map();
  for (const [section, value] of Object.entries(doc)) {
    if (!isObject(value)) {
      entries.set(`${section}\u0001`, canonical(value));
      continue;
    }
    entries.set(`${section}\u0001`, "{}");
    for (const [key, inner] of Object.entries(value)) {
      if (key !== "") entries.set(`${section}\u0001${key}`, canonical(inner));
    }
  }
  return entries;
}

/** The notes document as rows: { entries, chats, workItems, comments }. */
export function toRows(/** @type {Json} */ doc) {
  /** @type {Rows} */
  const rows = { entries: [], chats: [], workItems: [], comments: [] };
  for (const [section, value] of Object.entries(doc)) {
    if (!isObject(value)) {
      rows.entries.push({ [C.section]: section, [C.key]: "", [C.value]: value });
      continue;
    }
    if (Object.hasOwn(value, "")) throw new Error(`section ${section} has an empty key`);
    rows.entries.push({ [C.section]: section, [C.key]: "", [C.value]: {} });
    if (section === WORK_ITEMS) {
      for (const [thread, chat] of Object.entries(value)) chatRows(rows, thread, chat);
      continue;
    }
    for (const [key, inner] of Object.entries(value)) {
      rows.entries.push({ [C.section]: section, [C.key]: key, [C.value]: inner });
    }
  }
  return rows;
}

function chatRows(
  /** @type {Rows} */ rows,
  /** @type {string} */ thread,
  /** @type {unknown} */ chat,
) {
  if (!isObject(chat)) throw new Error(`chat ${thread} isn't an object`);
  const items = lift(chat, "items", Array.isArray);
  const general = lift(items.rest, "generalAsks", isObject);
  /** @type {Row} */
  const row = { [C.thread]: thread, [C.state]: general.rest };
  for (const [field, column] of Object.entries(CHAT_COLUMNS)) row[column] = text(chat[field]);
  rows.chats.push(row);
  const seen = new Set();
  const add = (/** @type {unknown} */ item, /** @type {number} */ position) => {
    if (!isObject(item)) throw new Error(`chat ${thread} has an item that isn't an object`);
    const id = needId(item.id, `an item in chat ${thread}`);
    if (seen.has(id)) throw new Error(`chat ${thread} has item id ${id} twice`);
    seen.add(id);
    const comments = lift(item, "comments", Array.isArray);
    /** @type {Row} */
    const itemRow = {
      [C.thread]: thread,
      [C.item]: id,
      [C.position]: position,
      [C.body]: comments.rest,
    };
    for (const [field, column] of Object.entries(ITEM_COLUMNS)) {
      itemRow[column] = field === "number" ? integer(item[field]) : text(item[field]);
    }
    rows.workItems.push(itemRow);
    const commentIds = new Set();
    /** @type {unknown[]} */ (comments.value ?? []).forEach((comment, at) => {
      if (!isObject(comment))
        throw new Error(`item ${id} in chat ${thread} has a comment that isn't an object`);
      const commentId = needId(comment.id, `a comment on item ${id} in chat ${thread}`);
      if (commentIds.has(commentId))
        throw new Error(`item ${id} in chat ${thread} has comment id ${commentId} twice`);
      commentIds.add(commentId);
      rows.comments.push({
        [C.thread]: thread,
        [C.item]: id,
        [C.comment]: commentId,
        [C.position]: at,
        [C.kind]: text(comment.kind) ?? "",
        [C.at]: time(comment.at),
        [C.by]: text(comment.by),
        [C.body]: comment,
      });
    });
  };
  /** @type {unknown[]} */ (items.value ?? []).forEach((item, position) => add(item, position));
  if (general.value !== undefined) add(general.value, GENERAL_POSITION);
}

const byPosition = (/** @type {Row} */ a, /** @type {Row} */ b) =>
  Number(a[C.position]) - Number(b[C.position]);

/** The document the rows describe; fromRows(toRows(doc)) equals doc (in canonical JSON). */
export function fromRows(/** @type {Partial<Rows>} */ rows) {
  /** @type {Json} */
  const doc = {};
  for (const row of rows.entries ?? []) {
    const section = String(row[C.section]);
    const key = String(row[C.key]);
    if (key === "") {
      if (!isObject(row[C.value]) || !isObject(doc[section])) {
        doc[section] = isObject(row[C.value]) ? {} : row[C.value];
      }
      continue;
    }
    if (!isObject(doc[section])) doc[section] = {};
    /** @type {Json} */ (doc[section])[key] = row[C.value];
  }
  /** @type {Map<string, Row[]>} */
  const commentsOf = new Map();
  for (const row of rows.comments ?? []) {
    const at = `${row[C.thread]}\u0001${row[C.item]}`;
    commentsOf.set(at, [...(commentsOf.get(at) ?? []), row]);
  }
  /** @type {Map<string, Row[]>} */
  const itemsOf = new Map();
  for (const row of rows.workItems ?? []) {
    const thread = String(row[C.thread]);
    itemsOf.set(thread, [...(itemsOf.get(thread) ?? []), row]);
  }
  const chats = rows.chats ?? [];
  if (chats.length > 0 && !isObject(doc[WORK_ITEMS])) doc[WORK_ITEMS] = {};
  for (const row of chats) {
    const thread = String(row[C.thread]);
    const build = (/** @type {Row} */ itemRow) => {
      const comments = (commentsOf.get(`${thread}\u0001${itemRow[C.item]}`) ?? [])
        .sort(byPosition)
        .map((comment) => comment[C.body]);
      return unlift(/** @type {Json} */ (itemRow[C.body]), "comments", comments);
    };
    const itemRows = (itemsOf.get(thread) ?? []).sort(byPosition);
    const general = itemRows.find((itemRow) => itemRow[C.position] === GENERAL_POSITION);
    const items = itemRows.filter((itemRow) => itemRow[C.position] !== GENERAL_POSITION).map(build);
    const withGeneral = unlift(
      /** @type {Json} */ (row[C.state]),
      "generalAsks",
      general && build(general),
    );
    /** @type {Json} */ (doc[WORK_ITEMS])[thread] = unlift(withGeneral, "items", items);
  }
  return doc;
}

/** A row's key, as one string, within its table. */
export function rowKey(/** @type {Table} */ table, /** @type {Row} */ row) {
  return JSON.stringify(TABLES[table].key.map((column) => row[column]));
}

/**
 * What turns `before` into `after`: per table, the rows to upsert (new or changed) and the keys
 * to delete (key columns only). Deleting a chat or item leaves its children in `deletes` too.
 */
export function diffRows(/** @type {Partial<Rows>} */ before, /** @type {Partial<Rows>} */ after) {
  /** @type {RowDiff} */
  const diff = {
    upserts: { entries: [], chats: [], workItems: [], comments: [] },
    deletes: { entries: [], chats: [], workItems: [], comments: [] },
  };
  for (const table of TABLE_NAMES) {
    const old = new Map((before[table] ?? []).map((row) => [rowKey(table, row), canonical(row)]));
    const seen = new Set();
    for (const row of after[table] ?? []) {
      const key = rowKey(table, row);
      seen.add(key);
      if (old.get(key) !== canonical(row)) diff.upserts[table].push(row);
    }
    for (const row of before[table] ?? []) {
      if (seen.has(rowKey(table, row))) continue;
      diff.deletes[table].push(
        Object.fromEntries(TABLES[table].key.map((column) => [column, row[column]])),
      );
    }
  }
  return diff;
}
