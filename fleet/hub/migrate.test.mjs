import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { DOC_TABLES, HISTORY_TABLES, MIGRATIONS_TABLE, TABLES } from "./hubSchema.mjs";
import {
  APPLICATION_NAME,
  checksumOf,
  connect,
  listMigrations,
  LOCK_KEY,
  main,
  parseEnv,
  planMigrations,
  status,
  up,
} from "./migrate.mjs";

const SECRET = "s3cret-pass";
// A made-up PEM shape (not a real certificate): only its form is checked here.
const CA = "-----BEGIN CERTIFICATE-----\nMIIBmadeup\n-----END CERTIFICATE-----";

describe("parseEnv", () => {
  it("accepts a local URL and a remote one with sslmode=require", () => {
    expect(
      parseEnv({ HUB_DATABASE_URL: "postgres://hub@localhost:5432/fleet_hub" }).databaseUrl,
    ).toContain("localhost");
    expect(
      parseEnv({
        HUB_DATABASE_URL: `postgresql://fleet_hub:${SECRET}@db.example.com:25060/fleet_hub?sslmode=require`,
        HUB_DATABASE_CA_CERT: CA,
      }).databaseUrl,
    ).toContain("db.example.com");
  });

  it("needs the CA for a remote host, verifies TLS with it, and keeps sslmode out of the URL", () => {
    const remote = `postgresql://fleet_hub:${SECRET}@db.example.com:25060/fleet_hub?sslmode=require`;
    expect(() => parseEnv({ HUB_DATABASE_URL: remote })).toThrow(
      /^migrate: HUB_DATABASE_CA_CERT is not set/,
    );
    expect(() => parseEnv({ HUB_DATABASE_URL: remote, HUB_DATABASE_CA_CERT: "nope" })).toThrow(
      /HUB_DATABASE_CA_CERT is not a PEM certificate/,
    );
    const config = parseEnv({ HUB_DATABASE_URL: remote, HUB_DATABASE_CA_CERT: CA });
    expect(config.databaseUrl).not.toContain("sslmode");
    expect(config.ssl).toEqual({ ca: CA, rejectUnauthorized: true });
    expect(parseEnv({ HUB_DATABASE_URL: "postgres://hub@localhost/fleet_hub" }).ssl).toBe(false);
    const client = connect(config.databaseUrl, config.ssl);
    expect(client.connectionParameters.ssl).toEqual({ ca: CA, rejectUnauthorized: true });
  });

  it.each([
    [undefined, "is not set"],
    ["   ", "is empty"],
    ["not a url", "is not a URL"],
    [`mysql://u:${SECRET}@localhost/db`, "postgres://"],
    [`postgres://u:${SECRET}@db.example.com/db`, "sslmode=require"],
    [`postgres://u:${SECRET}@db.example.com/db?sslmode=disable`, "sslmode=require"],
  ])("refuses %s naming the variable, never the value", (value, reason) => {
    expect(() => parseEnv({ HUB_DATABASE_URL: value })).toThrow(/HUB_DATABASE_URL/);
    expect(() => parseEnv({ HUB_DATABASE_URL: value })).toThrow(reason);
    try {
      parseEnv({ HUB_DATABASE_URL: value });
    } catch (error) {
      expect(String(error)).not.toContain(SECRET);
    }
  });
});

describe("listMigrations", () => {
  it("finds the migrations in order with a stable checksum", () => {
    const migrations = listMigrations();
    expect(migrations.map((m) => m.name)).toEqual(["001_core", "002_history", "003_living_docs"]);
    expect(migrations[0].checksum).toBe(checksumOf(migrations[0].sql));
  });

  it("refuses a badly named file and two files with one number", () => {
    const bad = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-mig-"));
    NodeFS.writeFileSync(NodePath.join(bad, "1_core.sql"), "");
    expect(() => listMigrations(bad)).toThrow("NNN_name.sql");
    const twice = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-mig-"));
    NodeFS.writeFileSync(NodePath.join(twice, "002_a.sql"), "");
    NodeFS.writeFileSync(NodePath.join(twice, "002_b.sql"), "");
    expect(() => listMigrations(twice)).toThrow("numbered 002");
  });
});

const files = [
  { name: "001_core", sql: "CREATE TABLE a ();", checksum: "c1" },
  { name: "002_next", sql: "CREATE TABLE b ();", checksum: "c2" },
];

it("planMigrations sorts files into applied, pending, changed and unknown", () => {
  const plan = planMigrations(files, [
    { name: "001_core", checksum: "edited", applied_at: "x" },
    { name: "003_newer", checksum: "c3", applied_at: "x" },
  ]);
  expect(plan.applied).toEqual([]);
  expect(plan.changed.map((m) => m.name)).toEqual(["001_core"]);
  expect(plan.pending.map((m) => m.name)).toEqual(["002_next"]);
  expect(plan.unknown).toEqual(["003_newer"]);
});

/** A stand-in for pg.Client that records each query and answers the runner's reads. */
function fakeClient({ table = false, applied = [], failOn, busy = false } = {}) {
  const queries = [];
  return {
    queries,
    async query(text, values) {
      queries.push(
        values ? [text.replace(/\s+/g, " ").trim(), values] : text.replace(/\s+/g, " ").trim(),
      );
      if (failOn && text === failOn) throw new Error("syntax error");
      if (text.startsWith("SELECT pg_try_advisory_lock")) return { rows: [{ locked: !busy }] };
      if (text.startsWith("SELECT to_regclass")) return { rows: [{ present: table }] };
      if (text.startsWith("SELECT name, checksum")) return { rows: applied };
      return { rows: [] };
    },
  };
}

describe("status", () => {
  it("reads only, and says everything is pending when schema_migrations does not exist", async () => {
    const client = fakeClient();
    const lines = [];
    const plan = await status(client, { migrations: files, log: (line) => lines.push(line) });
    expect(plan.pending).toHaveLength(2);
    expect(
      client.queries.every((q) => String(Array.isArray(q) ? q[0] : q).startsWith("SELECT")),
    ).toBe(true);
    expect(lines.at(-1)).toBe("0 applied, 2 pending, 0 changed");
  });
});

describe("up", () => {
  it("takes the lock, applies each pending file with its record in one transaction, then unlocks", async () => {
    const client = fakeClient({
      table: true,
      applied: [{ name: "001_core", checksum: "c1", applied_at: "x" }],
    });
    const lines = [];
    await up(client, { migrations: files, log: (line) => lines.push(line) });
    const texts = client.queries.map((q) => (Array.isArray(q) ? q[0] : q));
    expect(client.queries[0]).toEqual([
      "SELECT pg_try_advisory_lock($1::bigint) AS locked",
      [LOCK_KEY],
    ]);
    expect(texts[1]).toMatch(new RegExp(`^CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE}`));
    expect(texts.slice(-5)).toEqual([
      "BEGIN",
      "CREATE TABLE b ();",
      `INSERT INTO ${MIGRATIONS_TABLE} (name, checksum) VALUES ($1, $2)`,
      "COMMIT",
      "SELECT pg_advisory_unlock($1::bigint)",
    ]);
    expect(client.queries.at(-3)).toEqual([
      `INSERT INTO ${MIGRATIONS_TABLE} (name, checksum) VALUES ($1, $2)`,
      ["002_next", "c2"],
    ]);
    expect(lines).toEqual(["applied  002_next", "1 applied now, 1 already applied"]);
  });

  it("rolls back a failing file, stops, and still unlocks", async () => {
    const client = fakeClient({ table: true, failOn: "CREATE TABLE a ();" });
    await expect(up(client, { migrations: files, log: () => {} })).rejects.toThrow(
      "001_core failed and was rolled back",
    );
    const texts = client.queries.map((q) => (Array.isArray(q) ? q[0] : q));
    expect(texts).not.toContain("COMMIT");
    expect(texts).not.toContain("CREATE TABLE b ();");
    expect(texts.slice(-2)).toEqual(["ROLLBACK", "SELECT pg_advisory_unlock($1::bigint)"]);
  });

  it("refuses to run when an applied file was edited, applying nothing", async () => {
    const client = fakeClient({
      table: true,
      applied: [{ name: "001_core", checksum: "edited", applied_at: "x" }],
    });
    await expect(up(client, { migrations: files, log: () => {} })).rejects.toThrow(
      "001_core changed after it was applied",
    );
    expect(client.queries.map((q) => (Array.isArray(q) ? q[0] : q))).not.toContain("BEGIN");
  });
});

describe("up refuses", () => {
  it("when another runner holds the lock, touching nothing", async () => {
    const client = fakeClient({ busy: true });
    await expect(up(client, { migrations: files, log: () => {} })).rejects.toThrow(
      "another migrate is running",
    );
    expect(client.queries).toHaveLength(1);
  });

  it("a pending file numbered below one already applied", async () => {
    const client = fakeClient({
      table: true,
      applied: [{ name: "002_next", checksum: "c2", applied_at: "x" }],
    });
    await expect(up(client, { migrations: files, log: () => {} })).rejects.toThrow(
      "001_core would apply out of order",
    );
    expect(client.queries.map((q) => (Array.isArray(q) ? q[0] : q))).not.toContain("BEGIN");
  });
});

it("checksumOf ignores CRLF line endings", () => {
  expect(checksumOf("a;\r\nb;\r\n")).toBe(checksumOf("a;\nb;\n"));
});

describe("main", () => {
  it("prints usage for an unknown command and names the variable when it is missing", async () => {
    const lines = [];
    expect(await main([], {}, (line) => lines.push(line))).toBe(2);
    expect(await main(["up"], {}, (line) => lines.push(line))).toBe(2);
    expect(lines[0]).toMatch(/^usage:/);
    expect(lines[1]).toBe("migrate: HUB_DATABASE_URL is not set");
  });

  it("up-if-needed migrates only when this release's hub uses Postgres", async () => {
    const lines = [];
    const log = (line) => lines.push(line);
    // HUB_STORE=sqlite (the rollback): nothing to do, no database setting needed.
    expect(await main(["up-if-needed"], { HUB_STORE: "sqlite" }, log)).toBe(0);
    expect(lines.at(-1)).toBe("migrate: the hub's store is sqlite; nothing to migrate");
    // A preview hub never migrates.
    expect(await main(["up-if-needed"], { HUB_ENVIRONMENT: "preview" }, log)).toBe(0);
    // No database address and no HUB_STORE: the hub runs SQLite, nothing to migrate.
    expect(await main(["up-if-needed"], {}, log)).toBe(0);
    // HUB_STORE=shadow: it goes on to `up`, which first needs the database settings.
    expect(await main(["up-if-needed"], { HUB_STORE: "shadow" }, log)).toBe(2);
    expect(lines.slice(-2)).toEqual([
      "migrate: the hub's store is shadow",
      "migrate: HUB_DATABASE_URL is not set",
    ]);
    expect(await main(["up-if-needed"], { HUB_STORE: "mongo" }, log)).toBe(2);
  });

  it("opens one client named t3-fleet-hub-migrate with short timeouts", () => {
    const client = connect("postgres://hub@localhost/fleet_hub");
    expect(client.connectionParameters.application_name).toBe(APPLICATION_NAME);
    expect(client.connectionParameters.lock_timeout).toBe(5000);
  });
});

// Real Postgres, only when HUB_TEST_DATABASE_URL points at a local throwaway database. Never production.
const testUrl = process.env.HUB_TEST_DATABASE_URL;
describe.skipIf(!testUrl)("against Postgres (HUB_TEST_DATABASE_URL)", () => {
  it("up creates every table in a scratch schema, a second up changes nothing, status agrees", async () => {
    const client = connect(/** @type {string} */ (testUrl));
    await client.connect();
    const schema = `hub_test_${process.pid}_${NodeCrypto.randomUUID().slice(0, 8)}`;
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}`);
      const lines = [];
      const first = await up(client, { log: (line) => lines.push(line) });
      expect(first.pending.map((m) => m.name)).toEqual([
        "001_core",
        "002_history",
        "003_living_docs",
      ]);
      const { rows } = await client.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 ORDER BY table_name",
        [schema],
      );
      expect(rows.map((row) => row.table_name)).toEqual(
        [
          ...[
            ...Object.values(TABLES),
            ...Object.values(HISTORY_TABLES),
            ...Object.values(DOC_TABLES),
          ].map((table) => table.name),
          MIGRATIONS_TABLE,
        ].sort(),
      );
      const second = await up(client, { log: () => {} });
      expect(second.pending).toEqual([]);
      const now = await status(client, { log: () => {} });
      expect(now.applied.map((m) => m.name)).toEqual([
        "001_core",
        "002_history",
        "003_living_docs",
      ]);
      // The file itself re-runs cleanly (IF NOT EXISTS everywhere).
      for (const { sql } of listMigrations()) await client.query(sql);
    } finally {
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
      await client.end();
    }
  });
});
