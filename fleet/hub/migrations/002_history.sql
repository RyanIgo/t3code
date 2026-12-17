-- 002_history.sql: the permanent history the progress reports read (#199): every agent run, and
-- every release, finished item, test result and moment Rigo acted. No message text, ever.
-- Additive and re-runnable: two new tables, nothing existing is touched. The names are mirrored in
-- hubSchema.mjs (a test keeps the two in step). Both are written by upsert on their id, so a resend
-- or a backfill that runs again changes nothing.

CREATE TABLE IF NOT EXISTS agent_runs (         -- one row per agent run, from every machine
  run_id         text        PRIMARY KEY,
  environment_id text        NOT NULL,          -- the T3 it ran on; only that one may update the row
  machine        text        NOT NULL,
  repo           text,                          -- the T3 project's name, mapped to an app when read
  thread_id      text        NOT NULL,
  title          text,
  parent_thread  text,                          -- the chat a helper works for
  started_by     text        NOT NULL,          -- person | agent | schedule | hub | other
  started_at     timestamptz NOT NULL,
  ended_at       timestamptz,                   -- null while it runs
  status         text        NOT NULL,
  provider       text,
  model          text,
  input_tokens          bigint,                 -- cache reads and writes included; null = not reported
  cached_input_tokens   bigint,
  cache_creation_tokens bigint,
  output_tokens         bigint,                 -- reasoning included
  reasoning_tokens      bigint,
  other_input_tokens    bigint,                 -- the provider's own subagents and compaction
  other_output_tokens   bigint,
  recorded_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_runs_started ON agent_runs (started_at);

CREATE TABLE IF NOT EXISTS history_events (     -- what happened on the hub, kept for good
  id             text        PRIMARY KEY,       -- 'release:<deploy>', 'item:<item>', 'test:<item>/<comment>', ...
  kind           text        NOT NULL,          -- release | item | live | test | moment
  at             timestamptz NOT NULL,
  repo           text,                          -- the chat's app or T3 project, mapped when read
  thread_id      text,
  number         int,                           -- the release's or the item's number
  title          text,                          -- an item's title
  items          jsonb,                         -- a release's item numbers
  result         text,                          -- done|failed, finished|reopened, live, pass|fail, what Rigo did
  recorded_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS history_events_kind_at ON history_events (kind, at);
