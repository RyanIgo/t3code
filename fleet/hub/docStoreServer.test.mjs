// Living docs through the real hub with the flag on: a preview keeps them in its own PGlite. The doc
// files move in at start with their ids and versions, edits save to the database (never the files),
// a restart keeps them, and with the flag off the hub reads the files as before.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { cleanTabs, versionRecord, versionSummary } from "./livingDocs.mjs";

const pgliteThere = await import("@electric-sql/pglite").then(
  () => true,
  () => false,
);
const FLAG = "HUB_FLAG_ba95651c63a3-ok";
const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };
const ID = "c0ffee000235";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

let running = null;
async function startHub(data, flag) {
  const port = await freePort();
  const child = NodeChildProcess.spawn(
    process.execPath,
    [new URL("./server.mjs", import.meta.url).pathname],
    {
      env: {
        ...process.env,
        HUB_ENV: "preview",
        HUB_STORE: "sqlite",
        HUB_DATABASE_URL: "",
        [FLAG]: flag,
        // Doc editing has its own tests (docNotesServer.test.mjs): here agents edit directly.
        "HUB_FLAG_dc8b3997f2c0-ok": "off",
        HUB_PORT: String(port),
        HUB_CONNECTOR_PORT: String(await freePort()),
        HUB_DATA: data,
        HUB_WEB: data,
        HUB_OWNERS: "rigo@example.com",
        HUB_WHO_MAY: "off",
        HUB_CHAT_TOKENS: "off",
        HUB_GITHUB_TOKEN: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  await new Promise((resolve, reject) => {
    const take = (chunk) => {
      output += chunk;
      if (output.includes("hub listening")) resolve();
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${output}`)));
  });
  const hub = {
    child,
    output: () => output,
    json: async (path, init) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        headers: HEADERS,
        ...init,
      });
      return { status: response.status, body: await response.json() };
    },
    stop: () =>
      new Promise((resolve) => {
        child.once("exit", resolve);
        child.kill();
      }),
  };
  running = hub;
  return hub;
}

const post = (body) => ({ method: "POST", body: JSON.stringify(body) });

describe.skipIf(!pgliteThere)("living docs in the database (flag on, preview PGlite)", () => {
  let data;
  let hub;
  const at = "2026-12-29T09:00:00.000Z";
  beforeAll(async () => {
    data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-235-"));
    const dir = NodePath.join(data, "artifacts");
    NodeFS.mkdirSync(NodePath.join(dir, `${ID}-versions`), { recursive: true });
    const doc = {
      id: ID,
      kind: "doc",
      title: "Charter #226",
      thread: null,
      tabs: cleanTabs([{ key: "charter", title: "Charter", html: "<p>Goal</p>" }], 1).tabs,
      versions: [],
      state: null,
      submissions: [],
      history: [{ at, by: "rigo@example.com", change: "published" }],
      version: 1,
      createdAt: at,
      createdBy: "rigo@example.com",
      updatedAt: at,
    };
    const record = versionRecord(doc, { change: "published", by: "rigo@example.com", at });
    doc.versions = [versionSummary(record)];
    NodeFS.writeFileSync(NodePath.join(dir, `${ID}.json`), JSON.stringify(doc));
    NodeFS.writeFileSync(NodePath.join(dir, `${ID}-versions`, "1.json"), JSON.stringify(record));
    hub = await startHub(data, "on");
  });
  afterAll(async () => {
    if (running && running.child.exitCode === null) await running.stop();
    NodeFS.rmSync(data, { recursive: true, force: true });
  });

  it("moves the doc file in at start, keeping its id and version", async () => {
    expect(hub.output()).toContain("living docs: moved into the database");
    expect(NodeFS.existsSync(NodePath.join(data, "docs-pglite"))).toBe(true);
    const doc = await hub.json(`/fleet/artifacts/${ID}`);
    expect(doc.body).toMatchObject({ id: ID, version: 1, title: "Charter #226" });
    expect(doc.body.tabs[0].html).toBe("<p>Goal</p>");
  });

  it("saves a tab edit as a new version in the database, leaving the files as they were", async () => {
    const edited = await hub.json(
      `/fleet/artifacts/${ID}/tabs/charter`,
      post({ html: "<p>Goal, in Postgres</p>", author: "M9 helper", baseVersion: 1 }),
    );
    expect(edited.body).toEqual({ id: ID, version: 2 });
    expect(NodeFS.existsSync(NodePath.join(data, "artifacts", `${ID}-versions`, "2.json"))).toBe(
      false,
    );
    const file = JSON.parse(NodeFS.readFileSync(NodePath.join(data, "artifacts", `${ID}.json`)));
    expect(file.version).toBe(1);
    const two = await hub.json(`/fleet/artifacts/${ID}/versions/2`);
    expect(two.body).toMatchObject({ doc: ID, version: 2, change: "tab", author: "M9 helper" });
    const one = await hub.json(`/fleet/artifacts/${ID}/versions/1`);
    expect(one.body.tabs[0].html).toBe("<p>Goal</p>");
  });

  it("publishes a new doc straight into the database, with no file", async () => {
    const made = await hub.json("/fleet/artifacts", post({ kind: "doc", title: "New charter" }));
    expect(made.status).toBe(201);
    expect(NodeFS.existsSync(NodePath.join(data, "artifacts", `${made.body.id}.json`))).toBe(false);
    const restored = await hub.json(`/fleet/artifacts/${ID}/restore`, post({ version: 1 }));
    expect(restored.body).toEqual({ id: ID, version: 3, restoredFrom: 1 });
  });

  it("keeps everything across a restart", async () => {
    await hub.stop();
    hub = await startHub(data, "on");
    const doc = await hub.json(`/fleet/artifacts/${ID}`);
    expect(doc.body.version).toBe(3);
    expect(doc.body.versions.map((v) => v.change)).toEqual(["published", "tab", "restored"]);
  });

  it("reads the files as before with the flag off", async () => {
    await hub.stop();
    hub = await startHub(data, "off");
    const doc = await hub.json(`/fleet/artifacts/${ID}`);
    expect(doc.body.version).toBe(1);
  });
});
