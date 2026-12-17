// A refused Deploy press still saves the stale batch it closed, so a reload never offers it again.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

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

const DEV = "thread:dev-thread-0110";
const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };
const PAGE = { ...HEADERS, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-110-"));
  port = await freePort();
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
        HUB_WHO_MAY: "off",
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
});

afterAll(() => {
  hub?.kill();
  NodeFS.rmSync(data, { recursive: true, force: true });
});

const batch = (number, status, items, deploy = null) => ({
  id: `b${number}`,
  number,
  status,
  items,
  notPassed: [],
  deploy,
  log: [],
});
const item = (number, over = {}) => ({
  id: `wi_${number}`,
  number,
  title: `Item ${number}`,
  status: "done",
  comments: [],
  ...over,
});

async function notesDoc() {
  const record = await (
    await fetch(`http://127.0.0.1:${port}/fleet/desknotes`, { headers: HEADERS })
  ).json();
  return { record, doc: record.document ? JSON.parse(record.document) : {} };
}

describe("a refused Deploy press on a stale batch starts nothing, through the hub", () => {
  it("#4 approved, #5 stale, #6 used: a press naming #5 is refused and #5 reads as superseded", async () => {
    const { record, doc } = await notesDoc();
    doc.schemaVersion = 1;
    doc.apps ??= {};
    doc.workItems = {
      [DEV]: {
        version: 1,
        humanVersion: 1,
        items: [item(4), item(95, { deployedAt: "2026-12-10T22:27:50.124Z" }), item(96)],
        batches: [
          batch(4, "approved", [4]),
          batch(5, "approved", [95]),
          batch(6, "used", [95, 96], "d33"),
        ],
        deploys: [],
      },
    };
    const saved = await fetch(`http://127.0.0.1:${port}/fleet/desknotes`, {
      method: "PUT",
      headers: HEADERS,
      body: JSON.stringify({ baseVersion: record.version, document: JSON.stringify(doc) }),
    });
    expect(saved.status).toBe(200);
    const press = await fetch(`http://127.0.0.1:${port}/fleet/workitems/${DEV}`, {
      method: "POST",
      headers: PAGE,
      body: JSON.stringify({
        by: "Rigo",
        op: "deploy-request",
        urgency: "now",
        release: 5,
        items: [95],
      }),
    });
    expect(press.status).toBe(400);
    expect((await press.json()).error).toMatch(/Release 5 was stopped/);
    const view = await (
      await fetch(`http://127.0.0.1:${port}/fleet/workitems/${DEV}`, { headers: HEADERS })
    ).json();
    expect(view.batches[1]).toMatchObject({ status: "superseded", supersededBy: "b6" });
    expect(view.deploys).toEqual([]);
    expect(view.deployGate.batch).toBe("b4");
  });
});
