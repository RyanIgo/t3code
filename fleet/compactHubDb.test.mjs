import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { afterEach, describe, expect, it } from "vite-plus/test";

// fleet/compact-hub-db.sh against a stand-in hub host: ssh runs the command in a temp home,
// systemctl and curl are fakes that log what they were asked and answer as the test says.
const script = NodePath.join(import.meta.dirname, "compact-hub-db.sh");
const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

function fakeHost({ rows = 3000, keep = 50 } = {}) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "compact-hub-"));
  dirs.push(root);
  const home = NodePath.join(root, "home");
  const bin = NodePath.join(root, "bin");
  const data = NodePath.join(home, "t3-fleet-hub", "data");
  NodeFS.mkdirSync(data, { recursive: true });
  NodeFS.mkdirSync(NodePath.join(home, "t3-fleet-hub", "current"));
  NodeFS.mkdirSync(bin);
  NodeFS.copyFileSync(
    NodePath.join(import.meta.dirname, "hub", "dbCopy.mjs"),
    NodePath.join(home, "t3-fleet-hub", "current", "dbCopy.mjs"),
  );
  const db = new NodeSqlite.DatabaseSync(NodePath.join(data, "hub.sqlite"));
  db.exec("PRAGMA journal_mode = WAL; CREATE TABLE changes (id INTEGER PRIMARY KEY, value TEXT);");
  const insert = db.prepare("INSERT INTO changes (value) VALUES (?)");
  for (let row = 0; row < rows; row += 1) insert.run("x".repeat(1000));
  db.exec(`DELETE FROM changes WHERE id > ${keep}`);
  db.close();
  const log = NodePath.join(root, "log");
  const write = (name, body) =>
    NodeFS.writeFileSync(NodePath.join(bin, name), `#!/usr/bin/env bash\n${body}\n`, {
      mode: 0o755,
    });
  write("ssh", `cmd="\${@: -1}"; cd "$FAKE_HOME" && HOME="$FAKE_HOME" bash -c "$cmd"`);
  write(
    "systemctl",
    `echo "systemctl $*" >> "$FAKE_LOG"
case "$*" in
  *ActiveState*)
    [[ "$FAKE_BUS_ERROR" == yes && $(cat "$FAKE_HOME/stops" 2>/dev/null) == 2 ]] && { echo "Failed to connect to bus" >&2; exit 1; }
    if [[ -f "$FAKE_HOME/running" ]]; then echo active; else echo inactive; fi ;;
  *is-active*) [[ "$FAKE_BUS_ERROR" == yes ]] && exit 1; [[ -f "$FAKE_HOME/running" ]] ;;
  *stop*)
    n=$(( $(cat "$FAKE_HOME/stops" 2>/dev/null || echo 0) + 1 )); echo $n > "$FAKE_HOME/stops"
    if [[ "$FAKE_STOP_FAIL" == second && $n == 2 ]]; then exit 5; fi
    if [[ "$FAKE_STOP_FAIL" == first && $n == 1 ]]; then exit 5; fi
    rm -f "$FAKE_HOME/running" ;;
  *start*)
    if [[ "$FAKE_START_FAIL" == once && ! -f "$FAKE_HOME/start-failed" ]]; then
      touch "$FAKE_HOME/start-failed"; exit 1
    fi
    touch "$FAKE_HOME/running" ;;
  *show*) echo "Environment=HUB_OWNERS=rigo@example.com" ;;
esac`,
  );
  write(
    "curl",
    `case "$*" in
  *release/batches*) printf '{"batch":{}}\\n200' ;;
  *whoami*) [[ -f "$FAKE_HOME/running" && "$FAKE_DOWN" != yes ]] ;;
esac`,
  );
  write("sleep", "true");
  NodeFS.writeFileSync(NodePath.join(home, "running"), "");
  return { root, home, bin, data, log };
}

const run = (host, args, env = {}) =>
  NodeChildProcess.spawnSync("bash", [script, "fake-host", ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${host.bin}:${process.env.PATH}`,
      FAKE_HOME: host.home,
      FAKE_LOG: host.log,
      T3_FLEET_HUB_URL: "http://hub.invalid",
      ...env,
    },
  });
const rowsIn = (file) => {
  const db = new NodeSqlite.DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT count(*) AS n FROM changes").get().n;
  } finally {
    db.close();
  }
};

describe("the hub's one-time compaction", () => {
  it("refuses without an approved batch, before stopping anything", () => {
    const host = fakeHost();
    const result = run(host, []);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/no release batch/);
    expect(NodeFS.existsSync(host.log)).toBe(false);
  });

  it("--plan measures a snapshot and stops nothing", () => {
    const host = fakeHost();
    const before = NodeFS.statSync(NodePath.join(host.data, "hub.sqlite")).size;
    const result = run(host, ["--plan"]);
    expect(result.status).toBe(0);
    const measured = JSON.parse(result.stdout.trim().split("\n").at(-1));
    expect(measured.integrity).toBe("ok");
    expect(measured.after).toBeLessThan(before / 5);
    expect(NodeFS.existsSync(host.log)).toBe(false);
    expect(NodeFS.readdirSync(host.data).filter((name) => name.includes("measure"))).toEqual([]);
  });

  it("stops the hub, swaps in the compacted file, and removes the old one once it answers", () => {
    const host = fakeHost();
    const file = NodePath.join(host.data, "hub.sqlite");
    const before = NodeFS.statSync(file).size;
    const result = run(host, ["--batch", "b1"]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/Hub is up on the compacted file; it was stopped \d+ s/);
    expect(NodeFS.statSync(file).size).toBeLessThan(before / 5);
    expect(rowsIn(file)).toBe(50);
    expect(NodeFS.readdirSync(host.data).filter((name) => name.includes("pre-compact"))).toEqual(
      [],
    );
    expect(NodeFS.readFileSync(host.log, "utf8").match(/--user (stop|start)/g)).toEqual([
      "--user stop",
      "--user start",
    ]);
  });

  it("puts the old file back when the hub doesn't answer on the new one", () => {
    const host = fakeHost();
    const file = NodePath.join(host.data, "hub.sqlite");
    const before = NodeFS.statSync(file).size;
    const result = run(host, ["--batch", "b1"], { FAKE_DOWN: "yes" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/putting the old file back/);
    expect(NodeFS.statSync(file).size).toBe(before);
    expect(rowsIn(file)).toBe(50);
    expect(NodeFS.existsSync(NodePath.join(host.data, "hub.compact-failed.sqlite"))).toBe(true);
  });

  it("puts the old file back when the hub won't start on the new one", () => {
    const host = fakeHost();
    const file = NodePath.join(host.data, "hub.sqlite");
    const before = NodeFS.statSync(file).size;
    const result = run(host, ["--batch", "b1"], { FAKE_START_FAIL: "once" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/putting the old file back/);
    expect(result.stderr).toMatch(/back up on its old file/);
    expect(NodeFS.statSync(file).size).toBe(before);
    expect(rowsIn(file)).toBe(50);
  });

  it("compacts nothing when the hub can't be confirmed stopped first", () => {
    const host = fakeHost();
    const file = NodePath.join(host.data, "hub.sqlite");
    const before = NodeFS.statSync(file).size;
    const result = run(host, ["--batch", "b1"], { FAKE_STOP_FAIL: "first" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/Couldn't confirm the hub stopped; nothing compacted or moved/);
    expect(NodeFS.statSync(file).size).toBe(before);
  });

  it("moves no file when the hub's state can't be read after a failed stop", () => {
    const host = fakeHost();
    const result = run(host, ["--batch", "b1"], {
      FAKE_DOWN: "yes",
      FAKE_STOP_FAIL: "second",
      FAKE_BUS_ERROR: "yes",
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/nothing moved/);
    expect(NodeFS.existsSync(NodePath.join(host.data, "hub.pre-compact.sqlite"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(host.data, "hub.compact-failed.sqlite"))).toBe(false);
  });

  it("moves no file when the hub can't be stopped for the rollback", () => {
    const host = fakeHost();
    const result = run(host, ["--batch", "b1"], { FAKE_DOWN: "yes", FAKE_STOP_FAIL: "second" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/Couldn't stop the hub to put the old file back; nothing moved/);
    expect(NodeFS.existsSync(NodePath.join(host.data, "hub.pre-compact.sqlite"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(host.data, "hub.compact-failed.sqlite"))).toBe(false);
    expect(rowsIn(NodePath.join(host.data, "hub.sqlite"))).toBe(50);
  });
});
