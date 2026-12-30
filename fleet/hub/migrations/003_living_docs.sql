-- 003_living_docs.sql: living docs (charters' Charter, Plan, Sketches, Notes tabs) in Postgres (#235),
-- plus what #249 needs next: comments anchored to text in a tab, and suggested edits Rigo accepts or
-- turns down. Additive and re-runnable: four new tables, nothing existing is touched. The names are
-- mirrored in hubSchema.mjs (a test keeps the two in step). The doc and version files stay on disk
-- as they are; docsImport.mjs copies them in once, keeping each doc's id and version numbers.

CREATE TABLE IF NOT EXISTS living_docs (        -- one row per doc: what the page shows now
  doc_id      text        PRIMARY KEY,          -- the doc's 12-character id, as in its /a/<id> link
  title       text        NOT NULL,
  thread      jsonb,                            -- { environmentId, threadId } of the chat it belongs to
  version     int         NOT NULL CHECK (version >= 1),  -- its newest version number
  tabs        jsonb       NOT NULL,             -- [{ key, title, html, version }]: version = last changed in
  extra       jsonb       NOT NULL DEFAULT '{}'::jsonb,   -- the page's other parts (state, submissions, history);
                                                -- the version list is read from living_doc_versions
  created_at  timestamptz NOT NULL,
  created_by  text,
  updated_at  timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS living_doc_versions ( -- every version, whole, never changed once written
  doc_id        text        NOT NULL REFERENCES living_docs (doc_id),
  version       int         NOT NULL CHECK (version >= 1),
  title         text        NOT NULL,
  change        text        NOT NULL CHECK (change IN ('published', 'updated', 'tab', 'restored')),
  tab           text,                           -- the one tab a 'tab' edit changed
  restored_from int,                            -- the version a 'restored' copied back
  by            text,                           -- the sign-in that made it
  author        text,                           -- the name it reads as ("M8 helper")
  at            timestamptz NOT NULL,
  tabs          jsonb       NOT NULL,           -- [{ key, title, html }]: every tab as it was
  PRIMARY KEY (doc_id, version)
);

CREATE TABLE IF NOT EXISTS living_doc_comments ( -- #249: a comment on text in a tab, and its replies
  comment_id    text        PRIMARY KEY,
  doc_id        text        NOT NULL REFERENCES living_docs (doc_id),
  parent_id     text        REFERENCES living_doc_comments (comment_id), -- null = starts a thread
  tab           text        NOT NULL,
  version       int         NOT NULL,           -- the doc version the anchor was made on
  anchor_start  int,                            -- character range in the tab's text; null on replies
  anchor_end    int,
  quote         text,                           -- the text it was made on, to find it again later
  body          text        NOT NULL,
  by            text,
  author        text,
  channel       text        NOT NULL DEFAULT 'hub', -- where it came from: hub, sms, email, teams, agent
  at            timestamptz NOT NULL,
  resolved_at   timestamptz,                    -- set on the thread's first comment
  resolved_by   text,
  CHECK ((anchor_start IS NULL AND anchor_end IS NULL) OR (anchor_start >= 0 AND anchor_end IS NOT NULL AND anchor_end >= anchor_start))
);
CREATE INDEX IF NOT EXISTS living_doc_comments_doc ON living_doc_comments (doc_id, tab);
CREATE INDEX IF NOT EXISTS living_doc_comments_parent ON living_doc_comments (parent_id);
CREATE INDEX IF NOT EXISTS living_doc_comments_open ON living_doc_comments (doc_id)
  WHERE parent_id IS NULL AND resolved_at IS NULL;

CREATE TABLE IF NOT EXISTS living_doc_suggestions ( -- #249: an edit an agent proposes; Rigo decides
  suggestion_id text        PRIMARY KEY,
  doc_id        text        NOT NULL REFERENCES living_docs (doc_id),
  tab           text        NOT NULL,
  version       int         NOT NULL,           -- the doc version it was written against
  anchor_start  int         NOT NULL,           -- the character range in the tab's text it replaces
  anchor_end    int         NOT NULL,
  quote         text        NOT NULL,           -- the text it replaces
  replacement   text        NOT NULL,           -- what it would put there ('' = take it out)
  note          text,                           -- why, in a line
  by            text,
  author        text,
  channel       text        NOT NULL DEFAULT 'agent',
  at            timestamptz NOT NULL,
  status        text        NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'declined')),
  decided_at    timestamptz,
  decided_by    text,
  applied_version int,                          -- the doc version accepting it made
  CHECK (anchor_start >= 0 AND anchor_end >= anchor_start)
);
CREATE INDEX IF NOT EXISTS living_doc_suggestions_doc ON living_doc_suggestions (doc_id, status);
