// The store's one invariant, as a property: whatever the order of saves, failed mirrors, an
// unreachable database, mode switches and restarts, every entry the hub ever acknowledged is still
// in SQLite, in Postgres, or in a copy written before a resolve. Real stores: notesDb and pgStore
// on PGlite, in-process. Seeded, so a failure replays.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { UNREACHABLE, openHubStore } from "./hubStore.mjs";
import { openNotesDb } from "./notesDb.mjs";
import { isUnreachable, openPgStore } from "./pgStore.mjs";
import { scratchPostgres } from "./storeRestore.mjs";

const pgliteThere = await import("@electric-sql/pglite").then(
  () => true,
  () => false,
);

/** A small seeded random source (mulberry32). */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A pool that can be cut off, as when the cluster goes away. */
function cuttable(pool) {
  const link = { down: false };
  const refused = () =>
    Promise.reject(
      Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:25060"), { code: "ECONNREFUSED" }),
    );
  link.pool = {
    connect: () => (link.down ? refused() : pool.connect()),
    query: (text) => (link.down ? refused() : pool.connect().then((client) => client.query(text))),
  };
  return link;
}

/**
 * A pool whose transactions can be paused at BEGIN or COMMIT, as a slow database does: `arm(n)`
 * pauses the n-th such statement from now; `release()` lets every paused one go on.
 */
function pausable(pool) {
  const pauses = {
    armed: [],
    failing: [],
    losing: [],
    failed: 0,
    gates: [],
    seen: 0,
    flowing: false,
    onPause: () => {},
  };
  const wrap = (client) => ({
    ...client,
    query: async (text, values) => {
      if (/^\s*(BEGIN|COMMIT)\b/i.test(String(text))) {
        pauses.seen += 1;
        const failAt = pauses.failing.indexOf(pauses.seen);
        if (failAt !== -1) {
          // One dropped connection at this statement, as when the network resets: the server
          // rolls back what that connection had open (PGlite's one session has to be told).
          pauses.failing.splice(failAt, 1);
          pauses.failed += 1;
          if (/^\s*COMMIT\b/i.test(String(text))) await client.query("ROLLBACK");
          throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
        }
        const loseAt = pauses.losing.indexOf(pauses.seen);
        if (loseAt !== -1) {
          // The statement runs (a COMMIT commits), then the reply is lost with the connection.
          pauses.losing.splice(loseAt, 1);
          pauses.failed += 1;
          await client.query(text, values);
          throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
        }
        const at = pauses.armed.indexOf(pauses.seen);
        if (at !== -1 && !pauses.flowing) {
          pauses.armed.splice(at, 1);
          const paused = new Promise((resolve) => pauses.gates.push(resolve));
          pauses.onPause();
          await paused;
        }
      }
      return client.query(text, values);
    },
  });
  return {
    pool: { ...pool, connect: async () => wrap(await pool.connect()) },
    arm: (n) => pauses.armed.push(pauses.seen + n),
    /** The n-th BEGIN or COMMIT from now fails once with ECONNRESET. */
    failOnce: (n) => pauses.failing.push(pauses.seen + n),
    /** The n-th BEGIN or COMMIT from now runs, but its reply is lost once (ECONNRESET). */
    loseReplyOnce: (n) => pauses.losing.push(pauses.seen + n),
    failures: () => pauses.failed,
    release: () => {
      for (const go of pauses.gates.splice(0)) go();
    },
    /** Resolves once a statement is paused (at once if one already is). */
    pausedOne: () =>
      pauses.gates.length > 0
        ? Promise.resolve()
        : new Promise((resolve) => {
            pauses.onPause = () => {
              pauses.onPause = () => {};
              resolve();
            };
          }),
    /** While flowing, nothing pauses and every paused statement goes on. */
    flowing: (on) => {
      pauses.flowing = on;
      pauses.armed.splice(0);
      for (const go of pauses.gates.splice(0)) go();
    },
  };
}

/** Waits until `work` settles, with no statement paused meanwhile. */
async function drain(work, pauses) {
  pauses.flowing(true);
  try {
    await Promise.allSettled(work);
  } finally {
    pauses.flowing(false);
  }
}

const keysOf = (document) => Object.keys((document && JSON.parse(document).work) || {});

/** One seeded run; returns the steps taken and any acknowledged entry no side still holds. */
async function run(seed, steps) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-invariant-"));
  const database = await scratchPostgres({});
  const pauses = pausable(database.pool);
  const link = cuttable(pauses.pool);
  const raw = openNotesDb(NodePath.join(dir, "hub.sqlite"));
  raw.importOnce({ version: 3, document: JSON.stringify({ apps: {}, work: {} }) });
  const flaky = { mirror: false };
  // The mirror's SQLite write can fail (disk full, a crash between the two commits).
  const sqlite = {
    ...raw,
    save: (input) => {
      if (flaky.mirror && input.by === "pg-mirror") throw new Error("disk full");
      return raw.save(input);
    },
    close: () => {},
  };
  const acknowledged = new Set();
  const copies = [];
  const trail = [];
  let timers = [];
  let store = null;
  let count = 0;

  const listening = [];
  const open = async (mode) => {
    timers = [];
    // One process per start: an earlier store's listeners go with it.
    for (const stop of listening.splice(0)) stop();
    const view = {
      ...sqlite,
      onChange: (listener) => {
        const stop = raw.onChange(listener);
        listening.push(stop);
        return stop;
      },
    };
    store = await openHubStore({
      mode,
      sqlite: view,
      openPg: async () => ({
        store: await openPgStore({ pool: link.pool }),
        check: async () => ({ entries: 0, drift: 0, ids: [] }),
        ping: () => link.pool.query("SELECT 1"),
      }),
      isUnreachable: (error) => error?.code === "HUB_DB_UNREACHABLE" || isUnreachable(error),
      schedule: (task) => (timers.push(task), () => {}),
    });
  };
  const lost = async () => {
    const held = new Set(keysOf(raw.read().document));
    const pg = await openPgStore({ pool: database.pool });
    for (const key of keysOf(pg.read().document)) held.add(key);
    await pg.close?.();
    for (const copy of copies) for (const key of keysOf(copy.document)) held.add(key);
    return [...acknowledged].filter((key) => !held.has(key));
  };

  const save = async () => {
    const key = `k${(count += 1)}`;
    try {
      await store.change((doc) => void (doc.work[key] = { n: key }), "p");
      acknowledged.add(key);
      trail.push(`saved ${key}`);
    } catch (error) {
      if (error?.status !== 503) throw error;
      trail.push(`save ${key} refused`);
    }
  };

  // Work in flight: saves, resolves and retries overlap each other and paused transactions.
  let inflight = [];
  const unexpected = [];
  const launch = (work) =>
    inflight.push(Promise.resolve(work).catch((error) => void unexpected.push(String(error))));
  const settle = async () => {
    await drain(inflight, pauses);
    inflight = [];
    await store.flush?.();
  };

  try {
    await open("shadow");
    for (let step = 0; step < steps; step += 1) {
      const roll = next();
      if (roll < 0.35) {
        launch(save());
      } else if (roll < 0.45) {
        pauses.arm(1 + Math.floor(next() * 3));
        trail.push("pause a BEGIN/COMMIT");
      } else if (roll < 0.52) {
        pauses.release();
        trail.push("release pauses");
      } else if (roll < 0.56) {
        // SQLite changed behind the hub (another process, a hand restore): it must not be lost.
        const key = `o${(count += 1)}`;
        raw.change((doc) => void (doc.work[key] = { n: key }), "outside");
        acknowledged.add(key);
        trail.push(`outside ${key}`);
      } else if (roll < 0.6) {
        flaky.mirror = !flaky.mirror;
        trail.push(`mirror ${flaky.mirror ? "fails" : "works"}`);
      } else if (roll < 0.67) {
        link.down = !link.down;
        trail.push(`database ${link.down ? "down" : "up"}`);
      } else if (roll < 0.72) {
        for (const task of timers.splice(0)) launch(task());
        trail.push("timers");
      } else if (roll < 0.82 && store.resolve) {
        // Tried held or not: a resolve with nothing held answers so, under the same lock.
        const keep = pick(["sqlite", "pg"]);
        trail.push(`resolve keep ${keep}`);
        launch(
          store
            .resolve(keep, async (side, record) => {
              copies.push(structuredClone(record));
              for (let tick = 0; tick < 3; tick += 1) await Promise.resolve();
            })
            .catch((error) => {
              if (![503, 409].includes(error?.status) && !isUnreachable(error)) throw error;
              trail.push(`resolve keep ${keep} refused`);
            }),
        );
        for (let more = Math.floor(next() * 3); more >= 0; more -= 1) launch(save());
      } else if (roll < 0.86) {
        // Let work in flight move on: until one piece finishes or a statement pauses.
        if (inflight.length > 0) await Promise.race([...inflight, pauses.pausedOne()]);
        trail.push("progress");
      } else if (roll < 0.9) {
        await settle();
        trail.push("settle");
      } else {
        await settle();
        await store.close();
        const missing = await lost();
        if (missing.length || unexpected.length) return { trail, missing, unexpected };
        const mode = pick(["sqlite", "shadow", "pg", "pg"]);
        await open(mode);
        trail.push(`restart ${mode}`);
      }
    }
    await settle();
    await store.close();
    return { trail, missing: await lost(), unexpected };
  } finally {
    raw.close();
    await database.end();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!pgliteThere)("no acknowledged entry is ever lost (PGlite)", () => {
  it("across random saves, failed mirrors, outages, mode switches and restarts", async () => {
    for (let seed = 1; seed <= 24; seed += 1) {
      const { trail, missing, unexpected } = await run(seed, 80);
      const failed = missing.length > 0 || unexpected.length > 0;
      expect({ seed, missing, unexpected, trail: failed ? trail : [] }).toEqual({
        seed,
        missing: [],
        unexpected: [],
        trail: [],
      });
    }
  });
});

describe.skipIf(!pgliteThere)("the write lock (PGlite)", () => {
  it("a pg change paused at BEGIN, a hold, then resolve keep sqlite: no acknowledged entry is lost", async () => {
    // The auditor's replay: Postgres first, SQLite changed behind its back, two ordinary changes
    // submitted, the second paused at BEGIN. The first commits and its mirror finds the
    // divergence; resolve keep sqlite starts; the paused change is let go.
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-lock-"));
    const database = await scratchPostgres({});
    const pauses = pausable(database.pool);
    const sqlite = openNotesDb(NodePath.join(dir, "hub.sqlite"));
    sqlite.importOnce({ version: 3, document: JSON.stringify({ apps: {}, work: {} }) });
    const open = (mode) =>
      openHubStore({
        mode,
        sqlite: { ...sqlite, close: () => {} },
        openPg: async () => ({ store: await openPgStore({ pool: pauses.pool }) }),
        isUnreachable,
      });
    try {
      const first = await open("shadow");
      await first.flush();
      await first.close();
      const store = await open("pg");
      expect(store.status()).toMatchObject({ mode: "pg" });
      sqlite.change((doc) => void (doc.work.behind = { on: "sqlite only" }), "x");
      pauses.arm(3); // BEGIN and COMMIT of the first change, then the second's BEGIN
      const results = {};
      const change = (key) =>
        Promise.resolve(store.change((doc) => void (doc.work[key] = { on: key }), "x")).then(
          () => (results[key] = "acknowledged"),
          (error) => (results[key] = String(error)),
        );
      const one = change("a1");
      const two = change("a2");
      await one;
      const copies = [];
      const resolving = store
        .resolve("sqlite", async (side, record) => void copies.push(structuredClone(record)))
        .catch((error) => ({ error: String(error) }));
      await drain([two, resolving], pauses);
      await store.flush();
      await store.close();
      const reopened = await openPgStore({ pool: database.pool });
      const everywhere = [sqlite.read().document, reopened.read().document].concat(
        copies.map((copy) => copy.document),
      );
      for (const [key, outcome] of Object.entries(results))
        if (outcome === "acknowledged")
          expect({ key, found: everywhere.some((doc) => keysOf(doc).includes(key)) }).toEqual({
            key,
            found: true,
          });
      expect(keysOf(sqlite.read().document)).toContain("behind");
    } finally {
      sqlite.close();
      await database.end();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(!pgliteThere)("shadow never makes SQLite wait on Postgres (PGlite)", () => {
  /** A shadow or pg store over real SQLite and PGlite whose statements can pause or hang. */
  async function setup(mode, { failAt = 0, loseAt = 0, seed = false } = {}) {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-shadow-"));
    const database = await scratchPostgres({});
    const pauses = pausable(database.pool);
    const sqlite = openNotesDb(NodePath.join(dir, "hub.sqlite"));
    sqlite.importOnce({
      version: 3,
      document: JSON.stringify({ apps: {}, work: seed ? { seed: { on: "before" } } : {} }),
    });
    // The stall timers (per statement) and the store's retries, run by hand.
    const stalls = new Set();
    const retries = [];
    const open = (as) =>
      openHubStore({
        mode: as,
        sqlite: { ...sqlite, close: () => {} },
        openPg: async () => ({
          store: await openPgStore({
            pool: pauses.pool,
            timer: (run) => {
              const stall = { run };
              stalls.add(stall);
              return () => stalls.delete(stall);
            },
          }),
          ping: async () => {},
        }),
        isUnreachable: (error) => error?.code === "HUB_DB_UNREACHABLE" || isUnreachable(error),
        schedule: (task) => (retries.push(task), () => {}),
      });
    if (mode === "pg") {
      const first = await open("shadow");
      await first.flush();
      await first.close();
    }
    if (failAt) pauses.failOnce(failAt);
    if (loseAt) pauses.loseReplyOnce(loseAt);
    const store = await open(mode);
    await store.flush();
    const stall = () => {
      for (const entry of stalls) {
        stalls.delete(entry);
        entry.run();
      }
    };
    const work = () => keysOf(sqlite.read().document);
    const pgWork = async () => {
      const reopened = await openPgStore({ pool: database.pool });
      return keysOf(reopened.read().document);
    };
    /** Postgres's notes and its record of the match, as a restart would read them. */
    const pgState = async () => {
      const reopened = await openPgStore({ pool: database.pool });
      return {
        work: JSON.parse(reopened.read().document ?? "{}").work ?? null,
        matched: (await reopened.lastMatch())?.hash ?? null,
      };
    };
    const end = async () => {
      sqlite.close();
      await database.end();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    };
    const reopen = async (as) => {
      await store.close();
      return open(as);
    };
    return { store, pauses, stall, retries, work, pgWork, pgState, sqlite, reopen, end };
  }

  it("a sync paused at BEGIN: the next SQLite save is acknowledged at once", async () => {
    // The auditor's replay: BEGIN of the first background sync after save A pauses; save B must
    // still land in SQLite straight away.
    const { store, pauses, work, pgWork, end } = await setup("shadow");
    try {
      pauses.arm(1);
      await store.change((doc) => void (doc.work.A = { on: "a" }), "x");
      await pauses.pausedOne();
      const saved = store.change((doc) => void (doc.work.B = { on: "b" }), "x");
      expect(typeof saved?.then).not.toBe("function"); // acknowledged synchronously, as SQLite
      expect(work()).toEqual(expect.arrayContaining(["A", "B"]));
      expect(store.status()).toMatchObject({ mode: "shadow", readOnly: false });
      pauses.release();
      await store.flush();
      expect(await pgWork()).toEqual(expect.arrayContaining(["A", "B"]));
      await store.close();
    } finally {
      await end();
    }
  });

  it("a hung connection: the stalled sync is abandoned, counted, and retried from the latest notes", async () => {
    const { store, pauses, stall, work, pgWork, end } = await setup("shadow");
    try {
      pauses.arm(1); // this BEGIN never returns: a connection that hangs, not one refused
      store.change((doc) => void (doc.work.A = { on: "a" }), "x");
      await pauses.pausedOne();
      store.change((doc) => void (doc.work.B = { on: "b" }), "x");
      expect(work()).toEqual(expect.arrayContaining(["A", "B"]));
      stall(); // the statement timer fires
      await store.flush();
      // Abandoned and counted; the worker then caught up from the latest snapshot (B's save asked
      // for another pass).
      expect(store.status().shadow).toMatchObject({
        failed: 1,
        lastError: UNREACHABLE,
        behind: false,
      });
      expect(await pgWork()).toEqual(expect.arrayContaining(["A", "B"]));
      await store.close();
    } finally {
      await end();
    }
  });

  it("a resolve with nothing held during a paused sync: Postgres still gets the later save", async () => {
    // The auditor's replay: A's sync paused at BEGIN, B acknowledged in SQLite, resolve called
    // with no hold (409), BEGIN released. Postgres must get B with no further save.
    const { store, pauses, work, pgWork, end } = await setup("shadow");
    try {
      pauses.arm(1);
      await store.change((doc) => void (doc.work.A = { on: "a" }), "x");
      await pauses.pausedOne();
      await store.change((doc) => void (doc.work.B = { on: "b" }), "x");
      const resolving = store.resolve("sqlite", async () => {});
      pauses.release();
      expect(await resolving).toMatchObject({ resolved: false, reason: "Nothing is held" });
      await store.flush();
      expect(work()).toEqual(expect.arrayContaining(["A", "B"]));
      expect(await pgWork()).toEqual(expect.arrayContaining(["A", "B"]));
      expect(store.status()).toMatchObject({ shadow: { failed: 0, behind: false } });
      expect(store.status().held).toBeUndefined();
      await store.close();
    } finally {
      await end();
    }
  });

  it("a dropped pass is caught up by the timer, with no new save", async () => {
    const { store, pauses, stall, retries, pgWork, end } = await setup("shadow");
    try {
      pauses.arm(1);
      store.change((doc) => void (doc.work.A = { on: "a" }), "x");
      await pauses.pausedOne();
      stall();
      await store.flush();
      expect(store.status().shadow).toMatchObject({ failed: 1, behind: true });
      expect(await pgWork()).not.toContain("A");
      expect(retries).toHaveLength(1); // the catch-up timer, not a save, brings it back
      await retries.shift()();
      await store.flush();
      expect(store.status().shadow).toMatchObject({ failed: 1, behind: false });
      expect(await pgWork()).toContain("A");
      expect(retries).toHaveLength(0);
      await store.close();
    } finally {
      await end();
    }
  });

  it("a failed first backfill is retried by the timer until Postgres has the notes", async () => {
    // The auditor's replay: populated SQLite, empty reachable Postgres, one ECONNRESET at the
    // backfill's BEGIN (after the two statements that load the store), then normal use.
    const { store, pauses, retries, pgWork, end } = await setup("shadow", {
      seed: true,
      failAt: 3,
    });
    try {
      expect(pauses.failures()).toBe(1);
      expect(store.status().shadow).toMatchObject({
        connected: true,
        failed: 1,
        behind: true,
        state: "needs-backfill",
        pending: "backfill pending",
      });
      expect(await pgWork()).toEqual([]);
      expect(retries).toHaveLength(1); // retried by the timer, no save needed
      await retries.shift()();
      await store.flush();
      expect(await pgWork()).toEqual(["seed"]);
      await store.change((doc) => void (doc.work.after = { on: "a" }), "x");
      await store.flush();
      expect((await pgWork()).sort()).toEqual(["after", "seed"]);
      expect(store.status().shadow).toMatchObject({ behind: false, state: "in-step" });
      await store.close();
    } finally {
      await end();
    }
  });

  it("a lost reply to the backfill's COMMIT, then a delete: Postgres drops it, and a restart doesn't bring it back", async () => {
    // The auditor's replay: the first backfill's COMMIT runs but its reply is lost (load BEGIN and
    // COMMIT come first), then a deletion is acknowledged in SQLite.
    const { store, pauses, retries, sqlite, pgState, reopen, end } = await setup("shadow", {
      seed: true,
      loseAt: 4,
    });
    try {
      expect(pauses.failures()).toBe(1);
      await store.change((doc) => void delete doc.work.seed, "x");
      await store.flush();
      for (let round = 0; round < 10 && retries.length > 0; round += 1) {
        await retries.shift()();
        await store.flush();
      }
      expect(store.status().shadow).toMatchObject({ state: "in-step", behind: false });
      expect(await pgState()).toEqual({ work: {}, matched: sqlite.mark("matchHash") });
      const again = await reopen("shadow");
      await again.flush();
      expect(JSON.parse(sqlite.read().document).work).toEqual({});
      expect(again.status().held).toBeUndefined();
      await again.close();
    } finally {
      await end();
    }
  });

  it("one failure or lost reply at any step, with edits and deletes: Postgres converges, SQLite unchanged", async () => {
    // Every BEGIN and COMMIT in turn, from loading the store through the backfill, its match
    // record and the syncs of an add, a delete and an edit (and their match records). A failure
    // stops the statement; a lost reply lets it run and drops the answer.
    for (const how of ["failAt", "loseAt"])
      for (let at = 1; at <= 14; at += 1) {
        const { store, pauses, retries, sqlite, pgState, end } = await setup("shadow", {
          seed: true,
          [how]: at,
        });
        try {
          await store.change((doc) => void (doc.work.after = { on: "a" }), "x");
          await store.flush();
          await store.change((doc) => {
            delete doc.work.seed;
            doc.work.after = { on: "b" };
          }, "x");
          await store.flush();
          // Only scheduled retries from here: no save, no restart.
          for (let round = 0; round < 12 && retries.length > 0; round += 1) {
            await retries.shift()();
            await store.flush();
          }
          const step = `${how} ${at}`;
          expect({ step, fired: pauses.failures() }).toEqual({ step, fired: 1 });
          expect({ step, sqlite: JSON.parse(sqlite.read().document).work }).toEqual({
            step,
            sqlite: { after: { on: "b" } },
          });
          expect({ step, ...(await pgState()) }).toEqual({
            step,
            work: { after: { on: "b" } },
            matched: sqlite.mark("matchHash"),
          });
          expect({ step, shadow: store.status().shadow.state }).toEqual({
            step,
            shadow: "in-step",
          });
          await store.close();
        } finally {
          await end();
        }
      }
  });

  it("a hung connection in pg mode: the save fails with 503 and the hub goes read-only", async () => {
    const { store, pauses, stall, work, end } = await setup("pg");
    try {
      expect(store.status()).toMatchObject({ mode: "pg" });
      pauses.arm(1);
      const saving = store.change((doc) => void (doc.work.A = { on: "a" }), "x");
      await pauses.pausedOne();
      stall();
      await expect(saving).rejects.toMatchObject({ status: 503 });
      expect(store.status()).toMatchObject({ readOnly: true });
      expect(work()).not.toContain("A");
      await store.close();
    } finally {
      await end();
    }
  });
});
