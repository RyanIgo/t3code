// #86: the running hub refuses a Work Items write whose named chat isn't the chat that sent it.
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

const DEV = "thread:dev-thread-0001";
const HELPER = "thread:helper-chat-0002";

/** A desk write to the dev thread's items, as the desk sends it from chat `from` (null: no header). */
async function write(from, body) {
  const response = await fetch(`http://127.0.0.1:${port}/fleet/workitems/${DEV}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "tailscale-user-login": "rigo@example.com",
      ...(from ? { "x-t3-thread": from } : {}),
    },
    body: JSON.stringify({ by: "agent", ...body }),
  });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-86-"));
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
        HUB_GITHUB_TOKEN: "",
        // Not a chat-token test: tokens are off here (chatTokensServer covers them).
        HUB_CHAT_TOKENS: "off",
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

describe("#86: the hub checks which chat sent each change", () => {
  it("takes the dev thread and a helper as themselves, refuses a helper posing as the dev thread", async () => {
    const created = await write(DEV, { op: "create", title: "Header", actor: DEV });
    expect(created.status).toBe(200);
    const item = created.body.item.number;

    const asItself = await write(HELPER, { op: "comment", item, text: "on it", actor: HELPER });
    expect(asItself.status).toBe(200);

    const posing = await write(HELPER, { op: "comment", item, text: "as dev", actor: DEV });
    expect(posing.status).toBe(403);
    expect(posing.body.error).toMatch(/can't act as the dev thread/);

    const handToSelf = await write(HELPER, {
      op: "release-hand",
      batch: "1",
      helper: HELPER,
      actor: DEV,
    });
    expect(handToSelf.status).toBe(403);

    // A helper sending no name is itself, not the dev thread.
    const unnamed = await write(HELPER, { op: "release-hand", batch: "1", helper: HELPER });
    expect(unnamed.status).toBe(403);
    expect(unnamed.body.error).toMatch(/only the dev thread hands/);
  });
});
