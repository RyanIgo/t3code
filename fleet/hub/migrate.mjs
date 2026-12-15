// @ts-check
// The hub's Postgres migration runner (POSTGRES-PLAN.md sections 1 and 5).
//
//   node fleet/hub/migrate.mjs status   lists each migration as applied, pending or changed; changes nothing
//   node fleet/hub/migrate.mjs up       applies the pending ones in order, each in its own transaction
//
// The database is HUB_DATABASE_URL (checked at start; a missing or bad value stops it with the
// variable's name, never its value). One short-lived connection named t3-fleet-hub-migrate. `up` holds
// a Postgres advisory lock for its whole run, so two runners never apply the same file twice, and
// refuses to run when an applied file was edited afterwards (its checksum changed): a change is a new file.
// Each file runs inside one transaction (so no CREATE INDEX CONCURRENTLY); a long file may raise
// its own limit with SET LOCAL statement_timeout. Point HUB_DATABASE_URL at the cluster's direct port,
// never a transaction-mode connection pool: the lock and the transactions need one session.
// DRAFT: nothing calls this yet, and it must not be pointed at a real database before Rigo #1/#2.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import pg from "pg";
import { z } from "zod";

import { HUB_FLAG_IDS, hubFlagOn } from "./hubFlags.mjs";
import { MIGRATIONS_TABLE } from "./hubSchema.mjs";
import { storeMode } from "./hubStore.mjs";
import { withoutUrlTls } from "./pgStore.mjs";

export const APPLICATION_NAME = "t3-fleet-hub-migrate";
export const MIGRATIONS_DIR = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "migrations",
);
/** Fixed key for pg_advisory_lock; only this runner uses it. */
export const LOCK_KEY = "7165734201133041";
/** A migration file: three digits, underscore, lowercase name. */
const FILE_NAME = /^(\d{3})_[a-z0-9_]+\.sql$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", ""]);

/**
 * @typedef {{ name: string, sql: string, checksum: string }} Migration
 * @typedef {{ name: string, checksum: string, applied_at: Date | string }} AppliedRow
 * @typedef {{ query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }} Queryable
 * @typedef {(line: string) => void} Log
 */

const databaseUrl = z
  .string({ error: "is not set" })
  .trim()
  .superRefine((value, ctx) => {
    /** @param {string} message */
    const fail = (message) => ctx.addIssue({ code: "custom", message });
    if (value === "") return fail("is empty");
    if (!URL.canParse(value)) return fail("is not a URL");
    const url = new URL(value);
    if (!/^postgres(ql)?:$/.test(url.protocol))
      return fail("must start with postgres:// or postgresql://");
    const sslmode = url.searchParams.get("sslmode") ?? "";
    if (!LOCAL_HOSTS.has(url.hostname) && !/^(require|verify-ca|verify-full)$/.test(sslmode)) {
      fail("must set sslmode=require (or verify-ca/verify-full) for a non-local host");
    }
  });

// The cluster's CA (PEM): pg treats sslmode=require as verify-full, so a remote host is verified
// against it (the hub's pool does the same, pgStore.mjs).
const envSchema = z
  .object({ HUB_DATABASE_URL: databaseUrl, HUB_DATABASE_CA_CERT: z.string().trim().optional() })
  .superRefine((env, ctx) => {
    if (!URL.canParse(env.HUB_DATABASE_URL)) return;
    if (LOCAL_HOSTS.has(new URL(env.HUB_DATABASE_URL).hostname)) return;
    if (!env.HUB_DATABASE_CA_CERT)
      ctx.addIssue({
        code: "custom",
        path: ["HUB_DATABASE_CA_CERT"],
        message: "is not set (the database's CA certificate, PEM, for a non-local host)",
      });
    else if (!env.HUB_DATABASE_CA_CERT.includes("BEGIN CERTIFICATE"))
      ctx.addIssue({
        code: "custom",
        path: ["HUB_DATABASE_CA_CERT"],
        message: "is not a PEM certificate",
      });
  });

/**
 * Reads HUB_DATABASE_URL and HUB_DATABASE_CA_CERT once. Throws an Error naming the variable and what
 * is wrong, never its value. The URL comes back without its TLS settings (they would replace `ssl`).
 * @param {Record<string, string | undefined>} env
 * @returns {{ databaseUrl: string, ssl: false | { ca: string, rejectUnauthorized: true } }}
 */
export function parseEnv(env) {
  const parsed = envSchema.safeParse({
    HUB_DATABASE_URL: env.HUB_DATABASE_URL,
    HUB_DATABASE_CA_CERT: env.HUB_DATABASE_CA_CERT || undefined,
  });
  if (!parsed.success) {
    const reasons = parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
    throw new Error(`migrate: ${reasons.join("; ")}`);
  }
  const ca = parsed.data.HUB_DATABASE_CA_CERT;
  return {
    databaseUrl: withoutUrlTls(parsed.data.HUB_DATABASE_URL),
    ssl: ca ? { ca, rejectUnauthorized: true } : false,
  };
}

/** @param {string} sql */
export const checksumOf = (sql) =>
  NodeCrypto.createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex"); // same on a CRLF checkout

/**
 * The migration files in a folder, in order. Refuses a stray .sql name and two files with one number.
 * @param {string} [dir]
 * @returns {Migration[]}
 */
export function listMigrations(dir = MIGRATIONS_DIR) {
  const files = NodeFS.readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const numbers = new Set();
  return files.map((file) => {
    const match = FILE_NAME.exec(file);
    if (!match) throw new Error(`migrate: ${file} is not named NNN_name.sql`);
    if (numbers.has(match[1])) throw new Error(`migrate: two migrations are numbered ${match[1]}`);
    numbers.add(match[1]);
    const sql = NodeFS.readFileSync(NodePath.join(dir, file), "utf8");
    return { name: file.replace(/\.sql$/, ""), sql, checksum: checksumOf(sql) };
  });
}

/**
 * Compares the files with what the database says was applied.
 * @param {Migration[]} migrations
 * @param {AppliedRow[]} applied
 */
export function planMigrations(migrations, applied) {
  const byName = new Map(applied.map((row) => [row.name, row]));
  const onDisk = new Set(migrations.map((migration) => migration.name));
  const highest =
    applied
      .map((row) => row.name)
      .sort()
      .at(-1) ?? "";
  const pending = migrations.filter((m) => !byName.has(m.name));
  return {
    applied: migrations.filter((m) => byName.get(m.name)?.checksum === m.checksum),
    pending,
    /** Pending but numbered below one already applied (e.g. from another branch): would run out of order. */
    outOfOrder: pending.filter((m) => m.name < highest),
    changed: migrations.filter(
      (m) => byName.has(m.name) && byName.get(m.name)?.checksum !== m.checksum,
    ),
    /** Applied in the database but not in this release's files (a newer release ran first). */
    unknown: applied.filter((row) => !onDisk.has(row.name)).map((row) => row.name),
  };
}

/**
 * @param {Queryable} client
 * @returns {Promise<AppliedRow[]>}
 */
async function readApplied(client) {
  const { rows } = await client.query("SELECT to_regclass($1) IS NOT NULL AS present", [
    MIGRATIONS_TABLE,
  ]);
  if (!rows[0]?.present) return [];
  const result = await client.query(
    `SELECT name, checksum, applied_at FROM ${MIGRATIONS_TABLE} ORDER BY name`,
  );
  return result.rows;
}

/**
 * @param {ReturnType<typeof planMigrations>} plan
 * @param {Log} log
 */
function report(plan, log) {
  for (const m of plan.applied) log(`applied  ${m.name}`);
  for (const m of plan.changed)
    log(`CHANGED  ${m.name} (edited after it was applied; add a new migration instead)`);
  for (const m of plan.pending) log(`pending  ${m.name}`);
  for (const m of plan.outOfOrder)
    log(`ORDER    ${m.name} (numbered below one already applied; renumber it after the newest)`);
  for (const name of plan.unknown) log(`unknown  ${name} (applied, but not in these files)`);
}

/**
 * `status`: reads only. Does not create schema_migrations.
 * @param {Queryable} client
 * @param {{ migrations?: Migration[], log: Log }} options
 */
export async function status(client, { migrations = listMigrations(), log }) {
  const plan = planMigrations(migrations, await readApplied(client));
  report(plan, log);
  log(
    `${plan.applied.length} applied, ${plan.pending.length} pending, ${plan.changed.length} changed`,
  );
  return plan;
}

/**
 * `up`: under the advisory lock, applies each pending migration and its schema_migrations row in one
 * transaction. Stops at the first failure (that migration is rolled back; earlier ones stay).
 * @param {Queryable} client
 * @param {{ migrations?: Migration[], log: Log }} options
 */
export async function up(client, { migrations = listMigrations(), log }) {
  const { rows } = await client.query("SELECT pg_try_advisory_lock($1::bigint) AS locked", [
    LOCK_KEY,
  ]);
  if (!rows[0]?.locked)
    throw new Error("migrate: another migrate is running; try again when it ends");
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
        name       text        PRIMARY KEY,
        checksum   text        NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`,
    );
    const plan = planMigrations(migrations, await readApplied(client));
    if (plan.changed.length > 0) {
      report(plan, log);
      throw new Error(
        `migrate: refusing to run, ${plan.changed.map((m) => m.name).join(", ")} changed after it was applied`,
      );
    }
    if (plan.outOfOrder.length > 0) {
      report(plan, log);
      throw new Error(
        `migrate: refusing to run, ${plan.outOfOrder.map((m) => m.name).join(", ")} would apply out of order`,
      );
    }
    for (const name of plan.unknown) log(`unknown  ${name} (applied, but not in these files)`);
    for (const migration of plan.pending) {
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(`INSERT INTO ${MIGRATIONS_TABLE} (name, checksum) VALUES ($1, $2)`, [
          migration.name,
          migration.checksum,
        ]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw new Error(
          `migrate: ${migration.name} failed and was rolled back: ${/** @type {Error} */ (error).message}`,
          {
            cause: error,
          },
        );
      }
      log(`applied  ${migration.name}`);
    }
    log(`${plan.pending.length} applied now, ${plan.applied.length} already applied`);
    return plan;
  } finally {
    await client.query("SELECT pg_advisory_unlock($1::bigint)", [LOCK_KEY]).catch(() => {});
  }
}

/**
 * One connection, closed when done. Short timeouts so a migration never waits long on a busy table.
 * @param {string} connectionString
 * @param {false | { ca?: string, rejectUnauthorized: true }} [ssl] TLS, verified against the CA
 */
export function connect(connectionString, ssl = false) {
  return new pg.Client({
    connectionString,
    ssl,
    application_name: APPLICATION_NAME,
    connectionTimeoutMillis: 5000,
    statement_timeout: 60_000,
    lock_timeout: 5000,
    idle_in_transaction_session_timeout: 15_000,
  });
}

/** release-flags.json shipped beside the hub (a release) or at the repo root (a checkout). */
function releaseFlags() {
  for (const where of ["./release-flags.json", "../../release-flags.json"])
    try {
      return JSON.parse(NodeFS.readFileSync(new URL(where, import.meta.url), "utf8"));
    } catch {
      // Next place.
    }
  return null;
}

/**
 * @param {string[]} argv the arguments after the script
 * @param {Record<string, string | undefined>} env
 * @param {Log} log
 * @returns {Promise<number>} the exit code
 */
export async function main(argv, env, log, { flags = releaseFlags() } = {}) {
  let command = argv[0];
  if (command !== "status" && command !== "up" && command !== "up-if-needed") {
    log(
      "usage: node fleet/hub/migrate.mjs status|up|up-if-needed   (database from HUB_DATABASE_URL)",
    );
    return 2;
  }
  // The deploy's step: migrate only when this release's hub will use Postgres (hubStore.mjs).
  if (command === "up-if-needed") {
    let mode;
    try {
      mode = storeMode({
        flagOn: hubFlagOn(HUB_FLAG_IDS.pgStore, {
          environment: env.HUB_ENVIRONMENT,
          flags,
          override: env[`HUB_FLAG_${HUB_FLAG_IDS.pgStore}`],
        }),
        environment: env.HUB_ENVIRONMENT,
        store: env.HUB_STORE,
      });
    } catch (error) {
      log(`migrate: ${/** @type {Error} */ (error).message}`);
      return 2;
    }
    if (mode === "sqlite") {
      log("migrate: the hub's store is sqlite; nothing to migrate");
      return 0;
    }
    log(`migrate: the hub's store is ${mode}`);
    command = "up";
  }
  let config;
  try {
    config = parseEnv(env);
  } catch (error) {
    log(/** @type {Error} */ (error).message);
    return 2;
  }
  let migrations;
  try {
    migrations = listMigrations();
  } catch (error) {
    log(/** @type {Error} */ (error).message);
    return 1;
  }
  const client = connect(config.databaseUrl, config.ssl);
  try {
    await client.connect();
    await (command === "status" ? status : up)(client, { migrations, log });
    return 0;
  } catch (error) {
    log(/** @type {Error} */ (error).message);
    return 1;
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2), process.env, (line) =>
    process.stdout.write(`${line}\n`),
  );
}
