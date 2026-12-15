# Fleet hub: SQLite document -> Postgres (design plan)

Work Items #165 (decision) and #166–#172 (parts P1–P7) in the Dev platform chat. Rigo decided Postgres on 2026-12-15; the data-model and security questions in "Rigo's decisions" are open until recorded as Decided on #165.

Status: design only, nothing edited. Repo read: ~/t3code @ fleet/dev. Data sizes come from a preview copy
of the document (~/.cache/t3-fleet-dev/data/desknotes.json, version 10286, taken 2026-12-14), so they show
the shape, not live numbers.

## Verdict

Move the store, not the domain logic. The hub's ~30 view builders and the 2,900-line `changeItems` are
pure functions over one in-memory document (`notesDocument()` server.mjs:1747, `notes.change` at 15 call
sites, connectorTools.mjs:48-230). Keep that interface (`read / change / save / onChange`) and put a
Postgres store behind it:

- rows at **chat / item / comment** level for Work Items (`workItems` is 1.58 MB of the 2.4 MB document;
  one chat alone is 1.0 MB, server writes copy the whole chat entry into `changes` each time, which is
  why hub.sqlite reached 2.2 GB),
- one generic **entries** table (section, key, JSONB) for everything else, the same granularity as today's
  notesDb `entries` (notesDb.mjs:51-56),
- one global `rev` sequence plus a `change_events` feed.
  The hub keeps its in-memory cache, so reads stay fast and keep working if the cluster drops out. Most
  "small write actions" already exist (`POST /fleet/workitems/:thread` with about 50 ops; projects, records,
  tickets and snooze routes). The only whole-document writer left is desk.mjs `changeNotes`
  (fleet/skills/dev-desk/desk.mjs:146-165, used at :264 role and :822 set-field, both on `work`). The web
  app no longer PUTs desknotes; it only listens for the event (apps/web/src/fleet/hubEvents.ts:8).

## Today (verified)

- Store: notesDb.mjs. `entries(section,key,value)` holds one row per section key, `changes` logs a full
  value copy per save, and one global `version` lives in `meta` (notesDb.mjs:51-63, 126-150). `save()` diffs
  the incoming whole document per entry against `baseVersion`: if an entry someone else changed is touched it
  returns a conflict (409), otherwise it applies (:157-196). `check` lets the caller refuse per entry (:184-194).
- Route: GET/PUT `/fleet/desknotes` (server.mjs:420-485). Agent PUTs are checked by
  `notesWriteError` (whoMay.mjs:226-245: GUARDED_SECTIONS workItems/records/hubSettings/accountability
  refused; `work[x].role/parent` only for one's own chat, never auditor) and `retiredAskError`
  (oneAsk.mjs:20-33: no new `decisions`, no `work[x].waitingOnRigo`).
- Work Items writes: `writeWorkItems` (server.mjs:2253+) does sender/token/role checks, then
  `changeItems(doc.workItems[thread], body, ctx)` (workItems.mjs:844) with the who-may table
  (whoMay.mjs:28-100, `checkOp` :182).
- Events: SSE `/fleet/events` sends `desknotes {version}` on every save and `status` (server.mjs:315-335,
  3255-3258). Every T3 server also wakes on `desknotes` (apps/server/src/background/FleetHubWake.ts:31),
  so that event must keep coming.
- Durability: the desknotes.json mirror is written at most once a minute so an older hub can roll back
  (server.mjs:3253-3268). Changes are pruned hourly. A nightly SQLite backup keeps 14 days (:3274-3340).
- Previews: dev-review.sh:161-195 copies hub.sqlite to a preview hub, which runs frozen/read-only
  (server.mjs:974, 1749).
- Hub runtime: plain .mjs with **no npm dependencies** (fleet/hub has no package.json). Releases are
  rsynced by deploy-hub.sh and run under systemd with Doppler (deploy-hub.sh:141-161). Tests use
  `vite-plus/test`.
- Document sections (preview copy, entries count / bytes): workItems 34 / 1.58M, decisions 188 / 384K
  (retired, read-only), work 142 / 99K, backlog 189 / 82K, pageComments 4 / 73K, apps 8 / 55K,
  tickets 14 / 44K, pages 5 / 24K, inbox 16 / 18K, directions 10 / 16K, links, pins, pushed, records 11,
  projects 9, asksReminded, accountability, hubSettings (auditor), sprintGoals/Notes, releases, sheets,
  framing, stars, recordSeeds, schemaVersion.
- A chat's Work Items state: `items[]` (each with `comments[]` of kinds note 1430, test 276,
  result 224, question 231, decided 135, shot 19, review 2), `generalAsks` (the "Agent asks" item, id
  `asks`), `batches[]`, `deploys[]`, `chatAsks[]`, `activity[]` (capped at 400, activity.mjs:5),
  `phoneWakes[]`, `movedFrom[]`, `settleWoken{}`, `mode`, `record`, `chatTitle`, `app`, and counters
  `version/humanVersion/toldVersion/agentSeen/nextNumber`. Item ids are unique within a chat but not
  across chats (every `generalAsks` is `asks`). Comment ids are unique within an item.
- No credentials found in the document. hubSettings holds only the auditor thread.

## 1. Data model

A new database `fleet_hub` on the shared cluster with its own login role `fleet_hub` (Rigo #2).
Migrations live in `fleet/hub/migrations/NNN_name.sql`.

```sql
-- 001_core.sql
CREATE SEQUENCE hub_rev;                        -- one counter for every row and event

CREATE TABLE hub_entries (                      -- every section except workItems, as today's entries
  section    text        NOT NULL,
  key        text        NOT NULL,              -- '' = section marker / scalar section
  value      jsonb       NOT NULL,
  rev        bigint      NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  PRIMARY KEY (section, key)
);
CREATE INDEX hub_entries_rev ON hub_entries (rev);

CREATE TABLE chats (                            -- one row per workItems[threadId]
  thread_id  text PRIMARY KEY,
  app        text, mode text, record text, chat_title text,   -- promoted, read by lists
  state      jsonb NOT NULL,                    -- the rest: batches, deploys, chatAsks, activity,
                                                -- phoneWakes, movedFrom, settleWoken, counters
  rev bigint NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text
);
CREATE INDEX chats_app ON chats (app);

CREATE TABLE work_items (
  thread_id  text NOT NULL REFERENCES chats ON DELETE CASCADE,
  item_id    text NOT NULL,                     -- 'asks' = the chat's Agent asks item
  position   int  NOT NULL,                     -- order in items[] (general asks = -1)
  number     int, status text, kind text, type text, title text,  -- promoted
  body       jsonb NOT NULL,                    -- the item minus comments
  rev bigint NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text,
  PRIMARY KEY (thread_id, item_id)
);
CREATE INDEX work_items_status ON work_items (status) WHERE status <> 'done';
CREATE INDEX work_items_rev ON work_items (rev);

CREATE TABLE item_comments (
  thread_id  text NOT NULL, item_id text NOT NULL, comment_id text NOT NULL,
  position   int  NOT NULL,
  kind       text NOT NULL,                     -- note|question|test|result|decided|shot|review
  at         timestamptz, by text,              -- promoted
  body       jsonb NOT NULL,                    -- text, options, answer, pass, outcome, testId, ...
  rev bigint NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text,
  PRIMARY KEY (thread_id, item_id, comment_id),
  FOREIGN KEY (thread_id, item_id) REFERENCES work_items ON DELETE CASCADE
);
CREATE INDEX item_comments_open_q ON item_comments (thread_id) WHERE kind = 'question';
CREATE INDEX item_comments_rev ON item_comments (rev);

CREATE TABLE change_events (                    -- the feed: "everything since rev N"
  rev        bigint PRIMARY KEY,
  resource   text NOT NULL,                     -- 'entry' | 'chat' | 'item' | 'comment'
  id         text NOT NULL,                     -- 'backlog/35954816', '<thread>', '<thread>/<item>', '<thread>/<item>/<comment>'
  op         text NOT NULL CHECK (op IN ('upsert','delete')),
  action     text,                              -- 'workitems.comment', 'work.role', 'backfill', ...
  thread_id  text, app text,                    -- routing hints for clients
  at timestamptz NOT NULL DEFAULT now(), by text
);
CREATE INDEX change_events_at ON change_events (at);

CREATE TABLE hub_meta (name text PRIMARY KEY, value jsonb NOT NULL);  -- legacy version, backfill marks
```

Rules:

- Every write is one transaction. Each touched row gets `nextval('hub_rev')` and one `change_events`
  row; deletes leave an event only (a tombstone). Promoted columns are copied from the JSONB on every write,
  and the JSONB stays the source of truth while the shape moves.
- Later promotions, additive: `backlog` and `tickets` into their own tables, `activity`, `batches` and
  `deploys` out of `chats.state` into rows. Each needs Rigo's OK when its shape settles.
- No history tables. The feed carries no payloads and is pruned at 14 days. Undo uses DO point-in-time
  recovery or the nightly export (Rigo #8). The per-entry Needs-you history (entryHistory) stays inside the
  item JSON as today.
- Writes are already serialized in the hub process, so revs commit in order and "since N" cannot skip one.
  A second writer would need a commit watermark (`pg_snapshot_xmin`). Not needed now.
- Secret-bearing data stays on the hub box as files (Rigo #3): catalog (machine logins), machine-keys,
  rigo-auth, connector clients/tokens, push VAPID keys and subscriptions, chat tokens, fleet-updates,
  measures, artifacts, pageimages, files and server builds. Only the notes document moves.

## 2. API

Writes (all POST, JSON, zod-validated, each returns `{ rev, ...view }`):

- Already per-action, unchanged: `/fleet/workitems/:thread` (ops in whoMay.mjs:28-100),
  `/fleet/projects/...` (backlog, tickets, objectives, agents), `/fleet/records/...`, `/fleet/snooze`,
  `/fleet/reminders`, `/fleet/pins`, `/fleet/phone-now`, accountability and release routes.
- New: `POST /fleet/work/:thread` with `{op:'role', role, app?, parent?}` and `{op:'set', field, value}`.
  Per-action checks are ported from the diff rules: the sender must equal `:thread` (chat token, as
  `chatTrustError`), `role:'auditor'` is refused ("Rigo sets the auditor"), `field:'waiting'` with a value
  is refused (retired), and `field:'ask'` is refused. This is the same logic as notesWriteError +
  retiredAskError, but on the action instead of on a before/after diff. GUARDED_SECTIONS stops mattering
  because no route writes raw sections.
- Kept for compatibility, then retired: `GET/PUT /fleet/desknotes`. GET composes the document from the cache.
  PUT runs today's per-entry diff + check against the cache and writes only `work`, `inbox`, `links`,
  `pins`, `directions` and the other unguarded sections. Each call is logged with sender and user agent so
  we can see when old desk.mjs copies stop calling. It is removed one release batch after the logs show zero
  callers for 7 days.
- New feed: `GET /fleet/changes?since=<rev>&limit=500` returns `{ rev, events:[{rev,resource,id,op,thread,app}] }`,
  or 410 `resync` when `since` is older than the pruned feed.

Reads: keep the per-screen endpoints (`/fleet/workitems/:thread`, `/needs`, `/sidebar`, `/home`,
`/items-home`, `/projects`, `/projects/:app`, `/projects/:app/tickets`, `/tickets`, `/records`, `/pins`,
`/nav`). Each adds `rev` and `ETag: "<rev>"` and answers 304 to a matching `If-None-Match`. The ETag is
the chat's max rev for workitems and the global rev for cross-chat views. That turns the 1 MB Work Items
re-read (flag #139) into a 304 when nothing changed.

## 3. Freshness (web)

- Add `@tanstack/react-query` ^5 to apps/web. It is the only new dependency and replaces the hand-written
  cache in hubResource.ts. One `QueryClient` goes in the fleet root.
- Keys in `apps/web/src/fleet/hubKeys.ts`: `['hub','workitems',thread]`, `['hub','needs']`,
  `['hub','sidebar']`, `['hub','home']`, `['hub','items-home']`, `['hub','projects']`,
  `['hub','project',app]`, `['hub','tickets',app?]`, `['hub','records',app?]`, `['hub','pins']`,
  `['hub','nav']`, `['hub','updates']`, `['hub','whoami']`.
- `keysFor(event)`:
  - item, comment or chat of thread T: workitems/T, needs, items-home, sidebar, home.
  - entry `backlog|tickets|projects|apps|pages/<k>` with app A: project/A, projects, tickets, home.
  - entry `work/<T>`: sidebar, needs, workitems/T.
  - entry `records/*`: records, project/A.
  - entry `pins|asksReminded|phoneSnoozes|computerReminders`: pins, needs.
  - `status`: sidebar, needs, workitems (runs).
  - legacy `desknotes`: invalidate everything under `['hub']`, which is today's behaviour.
    `invalidateQueries` is debounced 150 ms, keeping the burst folding in hubEvents.ts:11.
- Polling fallback: `refetchInterval` only while the EventSource is closed or retrying, plus
  `refetchOnWindowFocus`. The queryFn sends `If-None-Match`, and a 304 keeps the cached data.
- Rebuild `createHubResource` on the QueryClient (`QueryObserver`) and keep its `useValue / useSelect /
  useStatus / refresh` signatures, so no screen changes in this project. Mutations wrap `postHub` with
  `useMutation`: `setQueryData` from the returned view, then invalidate `keysFor`.
- Later realtime: replace the SSE→invalidate bridge with `/fleet/changes` (or a WebSocket) carrying row
  deltas, then `setQueryData` on per-item caches. Screens only use hooks and keys, so they stay as they are.

## 4. Migration and cutover

One hub release flag `pgStore` (hubFlags.mjs, release-flags.json) plus `HUB_STORE=sqlite|shadow|pg` for
tests and emergencies. Stages, each shipped in an approved release batch:

1. **Shadow.** SQLite stays primary. On boot, if `hub_meta.backfill` is missing, the hub backfills every
   entry from `notes.read()` in one transaction (`action:'backfill'`). After each SQLite save
   (`notes.onChange`), the shadow writer upserts the changed entries into Postgres. Failures are logged and
   counted but never fail a request. The `desknotes` and `changes` SSE events are both sent.
2. **Drift check.** Hourly and on demand at `GET /fleet/store-check`: compose the document from Postgres,
   compare it entry by entry (canonical JSON, notesDb.mjs:10-20) with SQLite, and log
   `{ entries, drift, ids[] }`. Any drift raises a hub Needs-you entry, like hubLoad. Gate: zero drift for
   3 days and the round-trip test green on a fresh document copy.
3. **Flip (PG primary).** The cache boots from Postgres, writes commit to Postgres first, and SQLite plus
   desknotes.json are mirrored after commit. Rollback in one step: set `pgStore` off (or
   `HUB_STORE=shadow`) and restart. SQLite is current, so nothing is lost. An older hub release also starts
   from desknotes.json, as today.
4. **Retire.** After one clean release window, stop the SQLite mirror (keep the file read-only for 30
   days). Then retire the compatibility PUT (see §2), then the full GET once desk.mjs reads resources
   (#173: desk.mjs reads its own entry via GET /fleet/work/:thread, flag 120382a451b8; the whole GET is
   left only as its fallback for hubs without the route, next to the PUT fallback of #170).

- **desk.mjs / older agents.** The new desk.mjs calls `/fleet/work/:thread` and falls back to the PUT on
  404, so it works with old hubs. Old desk.mjs copies keep using the compatibility PUT through stage 3. Every
  machine updates through update-machines.sh, so the window is measured, not guessed.
- **Previews.** Previews must never write to the production database. `dev-review.sh` pulls
  `GET /fleet/store-export` (the composed document, owner-only) into the preview's SQLite store
  (`importOnce`). The preview keeps `HUB_STORE=sqlite`, and the frozen/read-only behaviour stays.
- **Backups.** DO managed daily backups with 7-day point-in-time recovery (to verify on the cluster). Plus
  a nightly hub export: the composed document, gzipped, in data/backups, 14 days kept, the same pruning as
  today. It is restorable with `importOnce` into SQLite or a re-backfill into Postgres. No pg_dump on the
  host, so no client install.
- **Cluster unreachable** (Rigo #4). Reads keep working from the in-memory cache. Writes answer 503 "Hub
  database unreachable; nothing was saved", and the web shows a banner. If the cluster is down at boot, the
  hub starts read-only from the SQLite mirror while it exists, then from the newest nightly export. A full
  cluster (53300) gets 5 retries over about 1 minute, like mcp-server's db-full.mjs. Alternative: a local
  outbox that replays actions later. It costs about 2 more days and adds replay-ordering risk.

## 5. Connection budget

- One `pg.Pool`: `max: HUB_PG_POOL_MAX` (default 3, range 1-10, zod-parsed at boot),
  `application_name: 't3-fleet-hub'`, `idleTimeoutMillis: 30000` (idle costs zero),
  `connectionTimeoutMillis: 5000`, `statement_timeout 10s`, `idle_in_transaction_session_timeout 15s`,
  SSL required. Migrations use 1 short-lived connection, `t3-fleet-hub-migrate`. No LISTEN connection for
  now, because the hub is the only writer. Add one (+1) when a separate realtime service exists.
- Line to add to ~/cfe/cfe-data-warehouse/docs/connection-budget.md (a new "Other applications" rows),
  in a separate PR in that repo:
  `| fleet hub (t3code) | t3-fleet-hub | HUB_PG_POOL_MAX | env | 3 |` and
  `| fleet hub migrations | t3-fleet-hub-migrate | 1 (only while migrating) | fixed | 1 |`.
- Secrets: `HUB_DATABASE_URL` in the hub's Doppler config with a v1 note (owner, expiry, renew, used-by).
  The host's IP is added to the cluster's trusted sources.

## Runtime decisions (implementation team's)

- New hub modules are **.mjs with `// @ts-check` + JSDoc types**, not TypeScript. The hub is an existing
  zero-build .mjs service rsynced and run directly by node. The TS rule covers new services and packages.
  TS would add a build or tsx step to deploy-hub.sh for one module family. Revisit when the hub itself is
  ported.
- The hub's first npm dependencies: `pg` ^8 and `zod` ^3/4 (whatever apps/web already pins), with
  fleet/hub/package.json + lockfile. deploy-hub.sh runs `npm ci --omit=dev` into the release directory
  before rsync (pg is pure JS). Logging goes through the hub's existing `log()`, injected into the store.
  Moving the hub to pino is a separate backlog item.
- Tests: vite-plus/test (vitest API). Pure modules use document fixtures. Postgres tests run against a
  native local Postgres when `HUB_TEST_DATABASE_URL` is set, and against a CI service container otherwise
  (Docker in CI only). Never against production.

## 6. Parts

| #   | Part                 | Inputs → outputs                                                                                                                                                                                                                                                                            | Depends                                                  | Size        |
| --- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------- |
| P1  | Schema + runner      | §1 → `migrations/001_core.sql`, `migrate.mjs` (`status`, `up`, advisory lock, `schema_migrations`), db-change-reviewer pass, budget-doc PR                                                                                                                                                  | Draft now. Apply only after Rigo #1/#2                   | S (½-1 d)   |
| P2  | Rows codec (pure)    | document → `hubRows.mjs`: `toRows(doc)`, `fromRows(rows)`, `diffRows(before, after)` → `{upserts, deletes}` by table+key. Round-trip test over every chat in a fresh document copy                                                                                                          | none: **start now**                                      | M (1-2 d)   |
| P3  | Postgres store       | P1+P2 → `pgStore.mjs` with notesDb's interface (`read, change, save, onChange, importOnce→backfill, prune`), serialized write queue, revs + change_events, in-memory cache, `storeCheck.mjs` drift                                                                                          | P1, P2                                                   | M-L (2-3 d) |
| P4  | Hub wiring + cutover | P3 → store selection (`HUB_STORE`, `pgStore` flag), shadow writer, zod env, `/fleet/changes`, `/fleet/store-check`, `/fleet/store-export`, ETag/304 on reads, SSE `changes` event (keeps `desknotes`), nightly export, read-only mode, package.json + deploy-hub.sh `npm ci` + migrate step | P3 (routes can stub on SQLite)                           | M (2 d)     |
| P5  | Agent actions        | → `POST /fleet/work/:thread` with ported checks + tests. desk.mjs uses it (404 → PUT fallback) and reads resources, not the whole document                                                                                                                                                  | none: **start now**                                      | S-M (1 d)   |
| P6  | Web freshness        | → react-query, `hubKeys.ts`, `keysFor`, `createHubResource` on QueryObserver (same API), SSE→invalidate (both events), polling only when SSE is down, If-None-Match                                                                                                                         | none: **start now** (works on today's `desknotes` event) | M (1-2 d)   |
| P7  | Previews + ops       | P4 → dev-review.sh via store-export, cluster-down test, RUNBOOK lines, backup restore drill                                                                                                                                                                                                 | P4                                                       | S (½ d)     |

Start now in parallel: P2, P5, P6, and P1 as a draft. P3 waits for P1 approval and P2. P4 then P7 follow.
About 8-11 helper-days in total, about 5 calendar days with three helpers, plus the 3-day shadow window
before the flip.

## Rigo's decisions (numbered, recommendation first)

1. **Data model.** Work Items as rows (chats, work_items, item_comments), everything else in one
   entries table with JSONB, one rev sequence + change_events. Rec: yes. Backlog, tickets and activity
   become their own tables later, when you OK each.
2. **Where.** A new database `fleet_hub` with its own login on the shared cluster, not a schema in an
   existing database. Rec: new database + login (isolation, nothing else can read it).
3. **What stays on the hub box.** Machine logins (catalog), machine keys, your password hash, connector
   tokens, push keys, chat tokens, artifacts, images and server builds stay as files. Only the notes move.
   Rec: yes.
4. **Cluster down.** The hub goes read-only with a banner and writes are refused until the cluster is back.
   The alternative is a local outbox that replays later. Rec: read-only for v1.
5. **Cutover gate.** Shadow writes for at least 3 days with zero drift, then flip in a release batch. The
   SQLite copy is kept current for one release window for one-step rollback. Rec: yes.
6. **History.** The 2.2 GB of full copies are dropped. Postgres keeps 14 days of "what changed" (no
   contents). Undo uses point-in-time recovery or a nightly export. Rec: yes.
7. **Connection share.** The hub takes at most 3 of the cluster's ~100 connections (4 later with realtime).
   Rec: yes.
8. **Previews** read a copy, never the production database. Rec: yes. It means a preview's data is as
   old as its last refresh.

## Assumed, not verified

- The hub host can reach the DO cluster (trusted sources / VPC) and runs Node ≥22.5 (it must already, for
  node:sqlite).
- DO backup/PITR retention on this cluster.
- The write rate (not measured). The serialized queue is fine at today's load, judging by the code.
- The return shape of every write route (whether each returns the new view for `setQueryData`).
- That no other client than desk.mjs PUTs desknotes. Only the repo was searched; old installed copies may.
- From the P1 db-change review (settle before `migrate.mjs up` first runs against the cluster):
  `HUB_DATABASE_URL` points at the cluster's direct port, not a transaction-mode pool (the runner's
  advisory lock and transactions need one session); pg 8.23 treats `sslmode=require` as full
  certificate verification, so the URL needs DO's CA (`sslrootcert=…&sslmode=verify-full`), never
  `no-verify`, checked once with `migrate.mjs status`; on PG15+ the `fleet_hub` login must own the
  database (or its `public` schema), since 001 creates its objects unqualified.
