// regression: a hub that stored device-bound logins before the guard served them to every client;
// what it serves now leaves them out, while the stored catalog stays as it was.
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

const fakeLogin = (tag, field) => ({
  connectionId: `bearer:fake-${tag}:https://${tag}.example.ts.net`,
  credential: { _tag: tag, [field]: `fake-${tag}-value` },
});
const STORED = {
  version: 7,
  updatedAt: "2026-12-14T15:37:37.108Z",
  updatedBy: "rigo@example.com",
  document: JSON.stringify({
    schemaVersion: 1,
    targets: [],
    credentials: [
      fakeLogin("BearerConnectionCredential", "token"),
      fakeLogin("DpopConnectionCredential", "accessToken"),
    ],
    remoteDpopTokens: [{ environmentId: "env-fake", accessToken: "fake-relay-value" }],
  }),
};

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-118-serve-"));
  // A catalog saved before the guard: one shared login, one device-bound, one relay token.
  NodeFS.writeFileSync(NodePath.join(data, "catalog.json"), JSON.stringify(STORED));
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

it("serves a fresh client the catalog without device-bound logins or relay tokens", async () => {
  const response = await fetch(`http://127.0.0.1:${port}/fleet/catalog`, { headers: HEADERS });
  expect(response.status).toBe(200);
  const record = await response.json();
  expect(record.version).toBe(7);
  const served = JSON.parse(record.document);
  expect(served.credentials.map((entry) => entry.credential._tag)).toEqual([
    "BearerConnectionCredential",
  ]);
  expect(served.remoteDpopTokens).toEqual([]);
  expect(record.document).not.toMatch(/DpopConnectionCredential|fake-relay/);
  // The stored catalog is left as it was.
  const stored = JSON.parse(NodeFS.readFileSync(NodePath.join(data, "catalog.json"), "utf8"));
  expect(stored).toEqual(STORED);
});

it("serves the same in a version conflict's answer", async () => {
  const response = await fetch(`http://127.0.0.1:${port}/fleet/catalog`, {
    method: "PUT",
    headers: HEADERS,
    body: JSON.stringify({ baseVersion: 1, document: JSON.stringify({ targets: [] }) }),
  });
  expect(response.status).toBe(409);
  expect((await response.json()).document).not.toMatch(/DpopConnectionCredential|fake-relay/);
});
