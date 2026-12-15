import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

import { MIGRATIONS_TABLE, REV_SEQUENCE, TABLES } from "./hubSchema.mjs";

const sql = NodeFS.readFileSync(
  NodePath.join(import.meta.dirname, "migrations", "001_core.sql"),
  "utf8",
);
const code = sql.replace(/--.*$/gm, "");

/** Each CREATE TABLE in the file → its column names, in order. */
function tablesIn(text) {
  const tables = new Map();
  for (const match of text.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)) {
    const columns = match[2]
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !/^(PRIMARY KEY|FOREIGN KEY|CONSTRAINT|UNIQUE|CHECK)\b/.test(line))
      .map((line) => line.split(/\s+/)[0]);
    tables.set(match[1], columns);
  }
  return tables;
}

it("001_core.sql creates exactly the tables and columns hubSchema.mjs names", () => {
  const expected = new Map(Object.values(TABLES).map((table) => [table.name, [...table.columns]]));
  expect(tablesIn(code)).toEqual(expected);
});

it("001_core.sql creates the rev sequence and leaves schema_migrations to the runner", () => {
  expect(code).toContain(`CREATE SEQUENCE IF NOT EXISTS ${REV_SEQUENCE};`);
  expect(code).not.toContain(MIGRATIONS_TABLE);
});

it("001_core.sql is additive and re-runnable: no drop, alter, truncate or delete; every create checks first", () => {
  const statements = code.replace(/ON DELETE CASCADE/g, "").replace(/'[^']*'/g, "''");
  expect(statements).not.toMatch(/\b(DROP|ALTER|TRUNCATE|DELETE|UPDATE|INSERT)\b/i);
  const creates = code.match(/CREATE (TABLE|INDEX|SEQUENCE)\b[^;]*?(?=\s|\()/g) ?? [];
  expect(creates.length).toBeGreaterThan(0);
  for (const statement of code.matchAll(/CREATE (?:TABLE|INDEX|SEQUENCE) (\S+ \S+ \S+)/g)) {
    expect(statement[1]).toMatch(/^IF NOT EXISTS/);
  }
});
