// @ts-check
// The hub's Postgres names in one place (POSTGRES-PLAN.md section 1). Code that reads or writes the
// tables imports them from here, so renaming a table or column is this file plus a new migration.
// hubSchema.test.mjs checks that the migrations create exactly these tables and columns.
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

/** The permanent history (002_history.sql), apart from the notes: the document codec never sees it. */
export const HISTORY_TABLES = Object.freeze({
  runs: Object.freeze({
    name: "agent_runs",
    columns: Object.freeze([
      "run_id",
      "environment_id",
      "machine",
      "repo",
      "thread_id",
      "title",
      "parent_thread",
      "started_by",
      "started_at",
      "ended_at",
      "status",
      "provider",
      "model",
      "input_tokens",
      "cached_input_tokens",
      "cache_creation_tokens",
      "output_tokens",
      "reasoning_tokens",
      "other_input_tokens",
      "other_output_tokens",
      "recorded_at",
    ]),
  }),
  events: Object.freeze({
    name: "history_events",
    columns: Object.freeze([
      "id",
      "kind",
      "at",
      "repo",
      "thread_id",
      "number",
      "title",
      "items",
      "result",
      "recorded_at",
    ]),
  }),
});

/** Living docs (003_living_docs.sql): docs, their versions, and the comments and suggested edits on them. */
export const DOC_TABLES = Object.freeze({
  docs: Object.freeze({
    name: "living_docs",
    columns: Object.freeze([
      "doc_id",
      "title",
      "thread",
      "version",
      "tabs",
      "extra",
      "created_at",
      "created_by",
      "updated_at",
    ]),
  }),
  versions: Object.freeze({
    name: "living_doc_versions",
    columns: Object.freeze([
      "doc_id",
      "version",
      "title",
      "change",
      "tab",
      "restored_from",
      "by",
      "author",
      "at",
      "tabs",
    ]),
  }),
  comments: Object.freeze({
    name: "living_doc_comments",
    columns: Object.freeze([
      "comment_id",
      "doc_id",
      "parent_id",
      "tab",
      "version",
      "anchor_start",
      "anchor_end",
      "quote",
      "body",
      "by",
      "author",
      "channel",
      "at",
      "resolved_at",
      "resolved_by",
    ]),
  }),
  suggestions: Object.freeze({
    name: "living_doc_suggestions",
    columns: Object.freeze([
      "suggestion_id",
      "doc_id",
      "tab",
      "version",
      "anchor_start",
      "anchor_end",
      "quote",
      "replacement",
      "note",
      "by",
      "author",
      "channel",
      "at",
      "status",
      "decided_at",
      "decided_by",
      "applied_version",
    ]),
  }),
});
