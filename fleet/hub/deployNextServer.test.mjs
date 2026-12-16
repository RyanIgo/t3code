// Through the hub: a live release with a busy machine is done, and that machine installs after it.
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

const DEV = "thread:dev-thread-0188";
const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };
const PAGE = { ...HEADERS, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-188-"));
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
        HUB_WHO_MAY: "on",
        HUB_FLAG_7d8fb1a9be75: "on",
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

const call = async (path, { method = "GET", headers = HEADERS, body } = {}) => {
  const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: answer.status, body: await answer.json() };
};
const CHAT = { ...HEADERS, "x-t3-thread": DEV };
const report = (over) =>
  call("/fleet/updates/report", {
    method: "POST",
    body: {
      machine: "BB-Igo",
      commit: "abc1234",
      ok: true,
      behind: 0,
      clientBehind: true,
      ...over,
    },
  });
const followUp = async () =>
  (await call(`/fleet/workitems/${DEV}`)).body.deploys[0].followUps[0].installedAt;

describe("a release is done once the hub is live", () => {
  it("records the busy machine, lets only it install under the used batch, then says installed", async () => {
    await report({});
    await report({ machine: "Mac-mini.local" });
    const record = (await call("/fleet/desknotes")).body;
    const doc = record.document ? JSON.parse(record.document) : {};
    doc.schemaVersion = 1;
    doc.apps ??= {};
    doc.workItems = {
      [DEV]: {
        version: 1,
        humanVersion: 1,
        items: [{ id: "wi_187", number: 187, title: "Item", status: "done", comments: [] }],
        batches: [
          { id: "b48", number: 48, status: "approved", items: [187], deploy: "d48", log: [] },
        ],
        deploys: [
          {
            id: "d48",
            number: 48,
            status: "running",
            batch: "b48",
            steps: [],
            items: [187],
            prs: [],
          },
        ],
      },
    };
    const saved = await call("/fleet/desknotes", {
      method: "PUT",
      headers: PAGE,
      body: { baseVersion: record.version, document: JSON.stringify(doc) },
    });
    expect(saved.status).toBe(200);
    const done = await call(`/fleet/workitems/${DEV}`, {
      method: "POST",
      headers: CHAT,
      body: { op: "deploy-done", by: "agent", actor: DEV, text: "live", later: ["BB-Igo"] },
    });
    expect(done.body.error).toBeUndefined();
    expect(await followUp()).toBeNull();

    const install = (machines) =>
      call("/fleet/updates/install?batch=b48", {
        method: "POST",
        headers: CHAT,
        body: { machines },
      });
    expect((await install(["Mac-mini.local"])).status).toBe(403);
    expect((await install(["BB-Igo"])).status).toBe(200);
    await report({ phase: "installing" });
    expect(await followUp()).toBeNull();
    // An old checkout with nothing to install isn't the release.
    await report({ clientBehind: false, behind: 3 });
    expect(await followUp()).toBeNull();
    await report({ clientBehind: false });
    expect(await followUp()).toBeTruthy();
    expect((await install(["BB-Igo"])).status).toBe(403);
  });
});
