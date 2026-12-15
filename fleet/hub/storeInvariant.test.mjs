// The store's one invariant, as a property: whatever the order of saves, failed mirrors, an
// unreachable database, mode switches and restarts, every entry the hub ever acknowledged is still
// in SQLite, in Postgres, or in a copy written before a resolve. Real stores: notesDb and pgStore
// on PGlite, in-process. Seeded, so a failure replays.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { openHubStore } from "./hubStore.mjs";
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

const keysOf = (document) => Object.keys((document && JSON.parse(document).work) || {});

/** One seeded run; returns the steps taken and any acknowledged entry no side still holds. */
async function run(seed, steps) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-invariant-"));
  const database = await scratchPostgres({});
  const link = cuttable(database.pool);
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
      trail.push(`save ${key}`);
    } catch (error) {
      if (error?.status !== 503) throw error;
      trail.push(`save ${key} refused`);
    }
  };

  try {
    await open("shadow");
    for (let step = 0; step < steps; step += 1) {
      const roll = next();
      if (roll < 0.4) {
        await save();
      } else if (roll < 0.55) {
        flaky.mirror = !flaky.mirror;
        trail.push(`mirror ${flaky.mirror ? "fails" : "works"}`);
      } else if (roll < 0.65) {
        link.down = !link.down;
        trail.push(`database ${link.down ? "down" : "up"}`);
      } else if (roll < 0.72) {
        for (const task of timers.splice(0)) await task();
        trail.push("timers");
      } else if (roll < 0.8 && store.resolve && store.status().held) {
        const keep = pick(["sqlite", "pg"]);
        // Saves race the resolve: started while its copy is being written, not after it.
        let copied;
        const copying = new Promise((resolve) => (copied = resolve));
        const resolving = store
          .resolve(keep, async (side, record) => {
            copies.push(structuredClone(record));
            copied();
            for (let tick = 0; tick < 3; tick += 1) await Promise.resolve();
          })
          .then(
            () => trail.push(`resolve keep ${keep}`),
            (error) => {
              if (![503, 409].includes(error?.status) && !isUnreachable(error)) throw error;
              trail.push(`resolve keep ${keep} refused`);
            },
          );
        const racing = [];
        if (next() < 0.5) racing.push(save());
        await Promise.race([copying, resolving]);
        for (let more = Math.floor(next() * 3); more >= 0; more -= 1) racing.push(save());
        await Promise.all([resolving, ...racing]);
      } else {
        await store.flush?.();
        await store.close();
        const missing = await lost();
        if (missing.length) return { trail, missing };
        const mode = pick(["sqlite", "shadow", "pg"]);
        await open(mode);
        trail.push(`restart ${mode}`);
      }
      await store.flush?.();
    }
    await store.flush?.();
    await store.close();
    return { trail, missing: await lost() };
  } finally {
    raw.close();
    await database.end();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!pgliteThere)("no acknowledged entry is ever lost (PGlite)", () => {
  it("across random saves, failed mirrors, outages, mode switches and restarts", async () => {
    for (let seed = 1; seed <= 24; seed += 1) {
      const { trail, missing } = await run(seed, 80);
      expect({ seed, missing, trail: missing.length ? trail : [] }).toEqual({
        seed,
        missing: [],
        trail: [],
      });
    }
  });
});
