// Through a running hub and the real desk tool: one press, from two screens at once, makes one release.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

let hub;
let port;
let data;
let output = "";
// Stands in for Tailscale Serve: adds the login header the desk tool itself never sends.
let serve;

const DEV = "thread:dev-thread-0180";
const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };
const PAGE = { ...HEADERS, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

const startHub = async () => {
  port = await freePort();
  output = "";
  hub = NodeChildProcess.spawn(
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
        HUB_WHO_MAY: "on",
        HUB_FLAG_3849e441fd42: "on",
        // Not a chat-token test: tokens are off here (chatTokensServer covers them).
        HUB_CHAT_TOKENS: "off",
        HUB_GITHUB_TOKEN: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  // Resolves on the hub's "listening" log line; rejects if it exits first.
  await new Promise((resolve, reject) => {
    const take = (chunk) => {
      output += chunk;
      if (output.includes("hub listening")) resolve();
    };
    hub.stdout.on("data", take);
    hub.stderr.on("data", take);
    hub.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${output}`)));
  });
};

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-180-"));
  await startHub();
});

beforeAll(async () => {
  serve = NodeHttp.createServer((req, res) => {
    const headers = { ...req.headers, "tailscale-user-login": HEADERS["tailscale-user-login"] };
    const out = NodeHttp.request(
      { host: "127.0.0.1", port, path: req.url, method: req.method, headers },
      (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      },
    );
    out.on("error", () => res.destroy());
    req.pipe(out);
  });
  await new Promise((resolve) => serve.listen(0, "127.0.0.1", resolve));
});

afterAll(() => {
  serve?.close();
  hub?.kill();
  NodeFS.rmSync(data, { recursive: true, force: true });
});

const call = async (path, { method = "GET", headers = HEADERS, body } = {}) => {
  const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: answer.status, body: await answer.json() };
};
const CHAT = { ...HEADERS, "x-t3-thread": DEV };
const passed = (number, at = "2999-01-01T00:00:00.000Z") => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  status: "done",
  flagged: true,
  comments: [
    { id: `t${number}`, kind: "test", by: "agent", at, text: "Look" },
    {
      id: `r${number}`,
      kind: "result",
      by: "Rigo",
      at,
      testId: `t${number}`,
      outcome: "pass",
    },
  ],
});
const view = async () => (await call(`/fleet/workitems/${DEV}`)).body;
const post = (headers, body) => call(`/fleet/workitems/${DEV}`, { method: "POST", headers, body });
const desk = (...args) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      process.execPath,
      [
        new URL("../skills/dev-desk/desk.mjs", import.meta.url).pathname,
        "items",
        ...args,
        "--chat",
        DEV,
      ],
      {
        // This test's own hub, never the live one.
        env: { ...process.env, T3_FLEET_HUB_URL: `http://127.0.0.1:${serve.address().port}` },
      },
      (_error, stdout, stderr) => resolve(stdout + stderr),
    );
  });

describe("one rolling release, through the hub", () => {
  it("goes from passed items to one release by one press", async () => {
    const record = (await call("/fleet/desknotes")).body;
    const doc = record.document ? JSON.parse(record.document) : {};
    doc.schemaVersion = 1;
    doc.apps ??= {};
    doc.workItems = {
      [DEV]: {
        version: 1,
        humanVersion: 1,
        items: [passed(1), passed(2), passed(5, "2026-12-04T12:00:00.000Z")],
        batches: [{ id: "b52", number: 52, status: "used", items: [9], deploy: "d71", log: [] }],
        deploys: [
          { id: "d71", number: 71, status: "done", batch: "b52", steps: [], items: [9], prs: [] },
        ],
      },
    };
    const saved = await call("/fleet/desknotes", {
      method: "PUT",
      headers: PAGE,
      body: { baseVersion: record.version, document: JSON.stringify(doc) },
    });
    expect(saved.status).toBe(200);
    expect((await view()).nextRelease).toMatchObject({
      number: 72,
      items: [1, 2],
      earlier: [5],
    });

    expect(await desk("release", "show")).toContain("Next: Release 72: #1, #2");
    expect(await desk("release", "propose", "--items", "1,2", "Two")).toContain("#1 is in it");
    expect((await view()).batches).toHaveLength(1);

    const press = { op: "deploy-request", urgency: "now", release: 72, items: [1, 2] };
    expect((await post(CHAT, { ...press, by: "agent", actor: DEV })).status).not.toBe(200);
    expect((await post(PAGE, { op: "deploy-request", urgency: "now" })).body.error).toMatch(
      /Reload/,
    );
    expect((await post(PAGE, { ...press, items: [1] })).body.error).toContain("#1 and #2");
    expect((await view()).deploys).toHaveLength(1);

    const both = await Promise.all([post(PAGE, press), post(PAGE, press)]);
    expect(both.map((answer) => answer.status)).toEqual([200, 200]);
    const after = await view();
    expect(after.deploys.map((deploy) => deploy.number)).toEqual([71, 72]);
    expect(after.batches.map((batch) => batch.number)).toEqual([52, 72]);
    expect(after.nextRelease).toMatchObject({ number: 73, items: [] });
    const shown = await desk("release", "show");
    expect(shown).toContain("release 72");
    expect(shown).not.toMatch(/batch #/i);

    expect(await desk("release", "add", "5")).toContain("#5 is in the next release");
    expect((await view()).nextRelease).toMatchObject({ items: [5], earlier: [] });
  });

  it("keeps the moment it was switched on through a restart", async () => {
    const since = () => {
      const db = new NodeSqlite.DatabaseSync(NodePath.join(data, "hub.sqlite"), { readOnly: true });
      const row = db.prepare("SELECT value FROM meta WHERE name = 'mark:rolling-since'").get();
      db.close();
      return row.value;
    };
    const before = since();
    expect(Date.parse(before)).toBeGreaterThan(0);
    const gone = new Promise((resolve) => hub.once("close", resolve));
    hub.kill();
    await gone;
    await startHub();
    expect(since()).toBe(before);
  });
});
