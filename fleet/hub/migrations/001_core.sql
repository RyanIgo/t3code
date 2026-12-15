-- 001_core.sql: the fleet hub's notes in Postgres (fleet/hub/POSTGRES-PLAN.md section 1).
-- DRAFT: the data model is not approved yet (Rigo #1/#2). Nothing applies this file until then.
-- Additive and re-runnable: every object is created only if it is missing; nothing is dropped
-- or altered. The table and column names are mirrored in hubSchema.mjs (a test keeps the two in step).
-- migrate.mjs runs this file in one transaction and records it in schema_migrations.

CREATE SEQUENCE IF NOT EXISTS hub_rev;          -- one counter for every row and event

CREATE TABLE IF NOT EXISTS hub_entries (        -- every section except workItems, as today's entries
  section    text        NOT NULL,
  key        text        NOT NULL,              -- '' = section marker / scalar section
  value      jsonb       NOT NULL,
  rev        bigint      NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  PRIMARY KEY (section, key)
);
CREATE INDEX IF NOT EXISTS hub_entries_rev ON hub_entries (rev);

CREATE TABLE IF NOT EXISTS chats (              -- one row per workItems[threadId]
  thread_id  text        PRIMARY KEY,
  app        text,                              -- promoted, read by lists
  mode       text,
  record     text,
  chat_title text,
  state      jsonb       NOT NULL,              -- the rest: batches, deploys, chatAsks, activity,
                                                -- phoneWakes, movedFrom, settleWoken, counters
  rev        bigint      NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
CREATE INDEX IF NOT EXISTS chats_app ON chats (app);

CREATE TABLE IF NOT EXISTS work_items (
  thread_id  text        NOT NULL REFERENCES chats (thread_id) ON DELETE CASCADE,
  item_id    text        NOT NULL,              -- 'asks' = the chat's Agent asks item
  position   int         NOT NULL,              -- order in items[] (general asks = -1)
  number     int,                               -- promoted
  status     text,
  kind       text,
  type       text,
  title      text,
  body       jsonb       NOT NULL,              -- the item minus comments
  rev        bigint      NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  PRIMARY KEY (thread_id, item_id)
);
CREATE INDEX IF NOT EXISTS work_items_status ON work_items (status) WHERE status <> 'done';
CREATE INDEX IF NOT EXISTS work_items_rev ON work_items (rev);

CREATE TABLE IF NOT EXISTS item_comments (
  thread_id  text        NOT NULL,
  item_id    text        NOT NULL,
  comment_id text        NOT NULL,
  position   int         NOT NULL,
  kind       text        NOT NULL,              -- note|question|test|result|decided|shot|review
  at         timestamptz,                       -- promoted
  by         text,
  body       jsonb       NOT NULL,              -- text, options, answer, pass, outcome, testId, ...
  rev        bigint      NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  PRIMARY KEY (thread_id, item_id, comment_id),
  FOREIGN KEY (thread_id, item_id) REFERENCES work_items (thread_id, item_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS item_comments_open_q ON item_comments (thread_id) WHERE kind = 'question';
CREATE INDEX IF NOT EXISTS item_comments_rev ON item_comments (rev);

CREATE TABLE IF NOT EXISTS change_events (      -- the feed: "everything since rev N"
  rev        bigint      PRIMARY KEY,
  resource   text        NOT NULL,              -- 'entry' | 'chat' | 'item' | 'comment'
  id         text        NOT NULL,              -- 'backlog/35954816', '<thread>', '<thread>/<item>', '<thread>/<item>/<comment>'
  op         text        NOT NULL CHECK (op IN ('upsert', 'delete')),
  action     text,                              -- 'workitems.comment', 'work.role', 'backfill', ...
  thread_id  text,                              -- routing hints for clients
  app        text,
  at         timestamptz NOT NULL DEFAULT now(),
  by         text
);
CREATE INDEX IF NOT EXISTS change_events_at ON change_events (at);

CREATE TABLE IF NOT EXISTS hub_meta (           -- legacy version, backfill marks
  name       text        PRIMARY KEY,
  value      jsonb       NOT NULL
);
