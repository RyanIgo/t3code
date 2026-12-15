// The store switch on a running hub (pgStore flag): the change feed, 304s, the "changes" event, store
// check and export, and read-only refusals. Postgres is never reached: the pg and shadow hubs point at
// a closed local port, so they show what the hub does while its database is out of reach.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const hubs = [];

function spawnHub() {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-169-"));
  const hub = { data, output: "" };
  hubs.push(hub);
  return { hub, data };
}

async function startHub(env) {
  const { hub, data } = spawnHub();
  const port = await freePort();
  hub.child = NodeChildProcess.spawn(
    process.execPath,
    [new URL("./server.mjs", import.meta.url).pathname],
    {
      env: {
        ...process.env,
        HUB_PORT: String(port),
        HUB_CONNECTOR_PORT: String(await freePort()),
        HUB_DATA: data,
        HUB_WEB: data,
        HUB_OWNERS: "rigo@example.com",
        HUB_GITHUB_TOKEN: "",
        HUB_CHAT_TOKENS: "off",
        HUB_DATABASE_URL: "",
        HUB_STORE: "",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  hub.url = `http://127.0.0.1:${port}`;
  hub.exited = new Promise((resolve) => hub.child.once("exit", resolve));
  await new Promise((resolve, reject) => {
    const take = (chunk) => {
      hub.output += chunk;
      if (hub.output.includes("hub listening")) resolve();
    };
    hub.child.stdout.on("data", take);
    hub.child.stderr.on("data", take);
    hub.child.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${hub.output}`)));
  });
  hub.call = async (path, { method = "GET", headers = {}, body } = {}) => {
    const response = await fetch(`${hub.url}${path}`, {
      method,
      headers: { "content-type": "application/json", ...LOGIN, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: response.status, body: parsed, headers: response.headers };
  };
  /** A whole-notes save that adds `work[thread]`, as the old desk did. */
  hub.saveWork = async (thread, value) => {
    const record = (await hub.call("/fleet/desknotes")).body;
    const doc = record.document ? JSON.parse(record.document) : {};
    doc.apps ??= {};
    doc.work = { ...doc.work, [thread]: value };
    return hub.call("/fleet/desknotes", {
      method: "PUT",
      body: { baseVersion: record.version, document: JSON.stringify(doc) },
    });
  };
  return hub;
}

afterAll(() => {
  for (const hub of hubs) {
    hub.child?.kill();
    NodeFS.rmSync(hub.data, { recursive: true, force: true });
  }
});

describe("HUB_STORE=sqlite (the one-step rollback)", () => {
  it("serves the change feed, 304s, the changes event, store check and export", async () => {
    const hub = await startHub({ HUB_STORE: "sqlite" });
    const events = await fetch(`${hub.url}/fleet/events`, { headers: LOGIN });
    const reader = events.body.getReader();
    let heard = "";
    const hearing = (async () => {
      while (!heard.includes("event: changes")) {
        const { value, done } = await reader.read();
        if (done) break;
        heard += new TextDecoder().decode(value);
      }
    })();

    const before = (await hub.call("/fleet/changes?since=0")).body.rev;
    expect((await hub.saveWork("thread:chat-0169", { on: "P4" })).status).toBe(200);
    await hearing;
    expect(heard).toMatch(/event: changes\ndata: .*"id":"work\/thread:chat-0169"/);
    expect(heard).toContain("event: desknotes");
    await reader.cancel();

    const feed = await hub.call(`/fleet/changes?since=${before}`);
    expect(feed.status).toBe(200);
    expect(feed.body.events).toContainEqual(
      expect.objectContaining({ resource: "entry", id: "work/thread:chat-0169", op: "upsert" }),
    );
    expect((await hub.call(`/fleet/changes?since=${feed.body.rev + 100}`)).status).toBe(410);

    const first = await hub.call("/fleet/needs");
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^"\d+\.[\w-]+"$/);
    expect((await hub.call("/fleet/needs", { headers: { "if-none-match": etag } })).status).toBe(
      304,
    );
    await hub.saveWork("thread:chat-0169", { on: "P4 again" });
    expect((await hub.call("/fleet/sidebar", { headers: { "if-none-match": etag } })).status).toBe(
      200,
    );

    const exported = await hub.call("/fleet/store-export");
    expect(exported.status).toBe(200);
    expect(exported.body.document.work["thread:chat-0169"]).toEqual({ on: "P4 again" });
    expect((await hub.call("/fleet/store-check")).body).toEqual({ mode: "sqlite", checked: false });
    const resolve = (body) => hub.call("/fleet/store-resolve", { method: "POST", body });
    expect((await resolve({ keep: "both" })).status).toBe(400);
    expect(await resolve({ keep: "sqlite" })).toMatchObject({
      status: 409,
      body: { error: expect.stringContaining("nothing is held") },
    });
    expect((await hub.call("/fleet/status")).body.store).toMatchObject({
      mode: "sqlite",
      readOnly: false,
    });
  });
});

describe("#178 the event stream's hello", () => {
  const helloOf = async (hub) => {
    const events = await fetch(`${hub.url}/fleet/events`, { headers: LOGIN });
    const reader = events.body.getReader();
    let heard = "";
    while (!/event: hello\ndata: .*\n/.test(heard)) {
      const { value, done } = await reader.read();
      if (done) break;
      heard += new TextDecoder().decode(value);
    }
    await reader.cancel();
    return JSON.parse(/event: hello\ndata: (.*)\n/.exec(heard)[1]);
  };

  it("names the notes version with the flag on, so a page that just read needn't re-read", async () => {
    const hub = await startHub({ HUB_STORE: "sqlite", HUB_FLAG_07bb6bd00737: "on" });
    expect((await hub.saveWork("thread:chat-0178", { on: "P4" })).status).toBe(200);
    const rev = (await hub.call("/fleet/changes?since=0")).body.rev;
    expect(await helloOf(hub)).toEqual({ version: rev, beatMs: 25_000 });
  });

  it("sends nothing for a save that changes nothing, so no page re-reads for it", async () => {
    const hub = await startHub({ HUB_STORE: "sqlite", HUB_FLAG_07bb6bd00737: "on" });
    expect((await hub.saveWork("thread:chat-0178", { on: "P4" })).status).toBe(200);
    const events = await fetch(`${hub.url}/fleet/events`, { headers: LOGIN });
    const reader = events.body.getReader();
    let heard = "";
    const hearing = (async () => {
      while (!heard.includes("event: changes")) {
        const { value, done } = await reader.read();
        if (done) break;
        heard += new TextDecoder().decode(value);
      }
    })();
    const before = (await hub.call("/fleet/changes?since=0")).body.rev;
    // The same value again: no entry changes, so no version and no event.
    expect((await hub.saveWork("thread:chat-0178", { on: "P4" })).status).toBe(200);
    expect((await hub.call("/fleet/changes?since=0")).body.rev).toBe(before);
    // The next real save is the first thing the stream says, with its row.
    expect((await hub.saveWork("thread:chat-0178", { on: "P5" })).status).toBe(200);
    await hearing;
    await reader.cancel();
    expect(heard.match(/event: desknotes/g)).toHaveLength(1);
    expect(heard).toContain(`event: desknotes\ndata: {"version":${before + 1}}`);
  });

  it("is empty with the flag off (the page re-reads everything, as before)", async () => {
    const hub = await startHub({ HUB_STORE: "sqlite", HUB_FLAG_07bb6bd00737: "off" });
    expect(await helloOf(hub)).toEqual({});
  });
});

describe("Postgres out of reach", () => {
  const unreachable = async () => ({
    HUB_DATABASE_URL: `postgres://fleet_hub@127.0.0.1:${await freePort()}/fleet_hub`,
    HUB_PG_SSL: "off",
  });

  it("pg first: the hub starts read-only, refuses saves with 503, and keeps reading", async () => {
    const hub = await startHub({ HUB_STORE: "pg", ...(await unreachable()) });
    const refused = await hub.saveWork("thread:chat-0169", { on: "x" });
    expect(refused.status).toBe(503);
    expect(refused.body.error).toBe("Hub database unreachable; nothing was saved");
    expect((await hub.call("/fleet/desknotes")).status).toBe(200);
    expect((await hub.call("/fleet/status")).body.store).toMatchObject({
      mode: "pg",
      readOnly: true,
    });
    const needs = (await hub.call("/fleet/needs")).body.needs;
    expect(needs).toContainEqual(expect.objectContaining({ threadId: "hub:store", urgent: true }));
    // Not held (only out of reach): there is nothing to resolve.
    expect(
      (await hub.call("/fleet/store-resolve", { method: "POST", body: { keep: "pg" } })).body,
    ).toMatchObject({ resolved: false });
  });

  it("shadow: SQLite keeps saving and the shadow shows it isn't connected", async () => {
    const hub = await startHub({ HUB_STORE: "shadow", ...(await unreachable()) });
    expect((await hub.saveWork("thread:chat-0169", { on: "x" })).status).toBe(200);
    expect((await hub.call("/fleet/status")).body.store).toMatchObject({
      mode: "shadow",
      readOnly: false,
      shadow: { connected: false },
    });
  });

  it("a missing database setting stops the start, naming the variable", async () => {
    const { hub, data } = spawnHub();
    const child = NodeChildProcess.spawn(
      process.execPath,
      [new URL("./server.mjs", import.meta.url).pathname],
      {
        env: {
          ...process.env,
          HUB_PORT: String(await freePort()),
          HUB_CONNECTOR_PORT: String(await freePort()),
          HUB_DATA: data,
          HUB_WEB: data,
          HUB_OWNERS: "rigo@example.com",
          HUB_GITHUB_TOKEN: "",
          HUB_DATABASE_URL: "",
          HUB_STORE: "pg",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    hub.child = child;
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const code = await new Promise((resolve) => child.once("exit", resolve));
    expect(code).not.toBe(0);
    expect(output).toContain("HUB_DATABASE_URL");
  });
});
