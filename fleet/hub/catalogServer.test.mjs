// The running hub keeps saving the catalog after a save it refuses: a malformed credential once
// left the save queue rejected, so every later save failed until a restart.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, expect, it } from "vite-plus/test";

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

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-118-"));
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

const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };

async function save(baseVersion, document) {
  const response = await fetch(`http://127.0.0.1:${port}/fleet/catalog`, {
    method: "PUT",
    headers: HEADERS,
    body: JSON.stringify({ baseVersion, document }),
  });
  return { status: response.status, body: await response.json() };
}

const valid = (label) =>
  JSON.stringify({ schemaVersion: 1, targets: [{ connectionId: "fake", label }], credentials: [] });

it("refuses a malformed catalog and keeps taking valid saves after it", async () => {
  expect((await save(0, valid("first"))).status).toBe(200);

  const badCredential = JSON.stringify({ schemaVersion: 1, targets: [], credentials: [null] });
  const refused = await save(1, badCredential);
  expect(refused.status).toBe(400);
  expect(refused.body.error).toMatch(/credentials/);
  const notJson = await save(1, "{not json");
  expect(notJson).toEqual({ status: 400, body: { error: "catalog not valid JSON" } });

  const next = await save(1, valid("second"));
  expect(next.status).toBe(200);
  expect(next.body.version).toBe(2);
  const stored = await (
    await fetch(`http://127.0.0.1:${port}/fleet/catalog`, { headers: HEADERS })
  ).json();
  expect(JSON.parse(stored.document).targets[0].label).toBe("second");
});
