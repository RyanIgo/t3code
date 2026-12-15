// @ts-check
// The hub's Postgres names in one place (POSTGRES-PLAN.md section 1). Code that reads or writes the
// tables imports them from here, so renaming a table or column is this file plus a new migration.
// hubSchema.test.mjs checks that migrations/001_core.sql creates exactly these tables and columns.
// DRAFT: the data model is not approved yet (Rigo #1/#2).

/** The one counter for every row and event. */
export const REV_SEQUENCE = "hub_rev";

/** The table migrate.mjs keeps its own record in (not created by a migration). */
export const MIGRATIONS_TABLE = "schema_migrations";

/** Tables and their columns, in the order 001_core.sql creates them. */
export const TABLES = Object.freeze({
  entries: Object.freeze({
    name: "hub_entries",
    columns: Object.freeze(["section", "key", "value", "rev", "updated_at", "updated_by"]),
  }),
  chats: Object.freeze({
    name: "chats",
    columns: Object.freeze([
      "thread_id",
      "app",
      "mode",
      "record",
      "chat_title",
      "state",
      "rev",
      "updated_at",
      "updated_by",
    ]),
  }),
  workItems: Object.freeze({
    name: "work_items",
    columns: Object.freeze([
      "thread_id",
      "item_id",
      "position",
      "number",
      "status",
      "kind",
      "type",
      "title",
      "body",
      "rev",
      "updated_at",
      "updated_by",
    ]),
  }),
  itemComments: Object.freeze({
    name: "item_comments",
    columns: Object.freeze([
      "thread_id",
      "item_id",
      "comment_id",
      "position",
      "kind",
      "at",
      "by",
      "body",
      "rev",
      "updated_at",
      "updated_by",
    ]),
  }),
  changeEvents: Object.freeze({
    name: "change_events",
    columns: Object.freeze([
      "rev",
      "resource",
      "id",
      "op",
      "action",
      "thread_id",
      "app",
      "at",
      "by",
    ]),
  }),
  meta: Object.freeze({
    name: "hub_meta",
    columns: Object.freeze(["name", "value"]),
  }),
});
