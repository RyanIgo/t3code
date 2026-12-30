import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

import { TABLES as CODEC_TABLES } from "./hubRows.mjs";
import {
  DOC_TABLES,
  HISTORY_TABLES,
  MIGRATIONS_TABLE,
  REV_SEQUENCE,
  TABLES,
} from "./hubSchema.mjs";

const sql = NodeFS.readFileSync(
  NodePath.join(import.meta.dirname, "migrations", "001_core.sql"),
  "utf8",
);
const code = sql.replace(/--.*$/gm, "");
const historySql = NodeFS.readFileSync(
  NodePath.join(import.meta.dirname, "migrations", "002_history.sql"),
  "utf8",
).replace(/--.*$/gm, "");

const docsSql = NodeFS.readFileSync(
  NodePath.join(import.meta.dirname, "migrations", "003_living_docs.sql"),
  "utf8",
).replace(/--.*$/gm, "");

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

it("002_history.sql adds exactly the history tables, re-runnable, and touches nothing else", () => {
  const expected = new Map(
    Object.values(HISTORY_TABLES).map((table) => [table.name, [...table.columns]]),
  );
  expect(tablesIn(historySql)).toEqual(expected);
  expect(historySql).not.toMatch(/\b(DROP|ALTER|TRUNCATE|DELETE|UPDATE|INSERT)\b/i);
  for (const statement of historySql.matchAll(/CREATE (?:TABLE|INDEX) (\S+ \S+ \S+)/g))
    expect(statement[1]).toMatch(/^IF NOT EXISTS/);
});

it("003_living_docs.sql adds exactly the doc tables, re-runnable, and touches nothing else", () => {
  const expected = new Map(
    Object.values(DOC_TABLES).map((table) => [table.name, [...table.columns]]),
  );
  expect(tablesIn(docsSql)).toEqual(expected);
  expect(docsSql.replace(/'[^']*'/g, "''")).not.toMatch(
    /\b(DROP|ALTER|TRUNCATE|DELETE|UPDATE|INSERT)\b/i,
  );
  for (const statement of docsSql.matchAll(/CREATE (?:TABLE|INDEX) (\S+ \S+ \S+)/g))
    expect(statement[1]).toMatch(/^IF NOT EXISTS/);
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

it("the rows codec (hubRows.mjs) writes only tables and columns the schema has", () => {
  const schema = new Map(Object.values(TABLES).map((table) => [table.name, table.columns]));
  for (const table of Object.values(CODEC_TABLES)) {
    expect(schema.has(table.name), table.name).toBe(true);
    for (const column of [...table.key, ...table.json]) {
      expect(schema.get(table.name), `${table.name}.${column}`).toContain(column);
    }
  }
});
