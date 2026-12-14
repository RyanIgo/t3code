// #88 on the running hub: per-machine keys and per-chat tokens with the flag on
// (HUB_CHAT_TOKENS=on) and off (the old behaviour). Fake keys only.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { chatToken } from "./chatTokens.mjs";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const ENV_A = "env-machine-a";
const ENV_B = "env-machine-b";
const KEY_A = "fake-key-machine-a-000000000000000000000000000";
const KEY_A2 = "fake-key-machine-a-reinstalled-0000000000000000";
const KEY_B = "fake-key-machine-b-000000000000000000000000000";
const DEV = "thread:dev-thread-0088";
const OTHER = "thread:other-thread-0089";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const PAGE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
const asChat = (chat, token) => ({
  "x-t3-thread": chat,
  ...(token === undefined ? {} : { "x-t3-chat-token": token }),
});

async function startHub(chatTokens) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-88-"));
  const port = await freePort();
  const child = NodeChildProcess.spawn(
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
        HUB_WHO_MAY: "on",
        HUB_CHAT_TOKENS: chatTokens,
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
  const call = async (path, { method = "GET", headers = {}, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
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
    return { status: response.status, body: parsed, text };
  };
  return {
    call,
    report: (environmentId, key, threads) =>
      call("/fleet/chats", {
        method: "POST",
        headers: key ? { authorization: `Bearer ${key}` } : {},
        body: {
          environmentId,
          machine: environmentId,
          projects: [],
          threads: threads.map((id) => ({ id, title: id, status: "idle", archivedAt: null })),
        },
      }),
    create: (chat, headers) =>
      call(`/fleet/workitems/${chat}`, {
        method: "POST",
        headers,
        body: { op: "create", title: "A change", by: "agent" },
      }),
    output: () => output,
    stop: () => {
      child.kill();
      NodeFS.rmSync(data, { recursive: true, force: true });
    },
  };
}

describe("#88 on the running hub, flag on", () => {
  let hub;
  beforeAll(async () => {
    hub = await startHub("on");
  });
  afterAll(() => hub?.stop());

  it("enrolls a machine's first key and pins its chats; never shows the key", async () => {
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(200);
    const keys = await hub.call("/fleet/machine-keys");
    expect(keys.body).toMatchObject({ enforced: true, policy: "first", waiting: [] });
    expect(keys.body.machines).toEqual([
      expect.objectContaining({ environmentId: ENV_A, chats: 1 }),
    ]);
    expect(keys.text).not.toContain(KEY_A);
    expect(hub.output()).not.toContain(KEY_A);
  });

  it("takes a chat's write with its own token", async () => {
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(200);
  });

  it("refuses a write whose token is for another chat", async () => {
    const refused = await hub.create(DEV, asChat(DEV, chatToken(KEY_A, OTHER)));
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/doesn't match/);
  });

  it("refuses a chat's write with no token", async () => {
    const refused = await hub.create(DEV, asChat(DEV));
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/no chat token/);
  });

  it("refuses a chat no keyed machine has reported", async () => {
    const refused = await hub.create(OTHER, asChat(OTHER, chatToken(KEY_A, OTHER)));
    expect(refused.status).toBe(403);
  });

  it("still takes Rigo's own page with no token", async () => {
    expect((await hub.create(DEV, PAGE)).status).toBe(200);
  });

  it("keeps a chat on its first machine when a second machine reports it", async () => {
    expect((await hub.report(ENV_B, KEY_B, [DEV])).status).toBe(200);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_B, DEV)))).status).toBe(403);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(200);
  });

  it("refuses a changed key until Rigo allows it on Needs you", async () => {
    const changed = await hub.report(ENV_A, KEY_A2, [DEV]);
    expect(changed.status).toBe(403);
    const needs = (await hub.call("/fleet/needs")).body.needs;
    const waiting = needs.filter((need) => need.machineKey === ENV_A);
    expect(waiting).toHaveLength(1);
    expect(JSON.stringify(needs)).not.toContain(KEY_A2);

    // A chat can't allow a key; only Rigo's page can.
    const byChat = await hub.call(`/fleet/machine-keys/${ENV_A}`, {
      method: "POST",
      headers: asChat(DEV, chatToken(KEY_A, DEV)),
      body: { outcome: "allow" },
    });
    expect(byChat.status).toBe(403);

    const allowed = await hub.call(`/fleet/machine-keys/${ENV_A}`, {
      method: "POST",
      headers: PAGE,
      body: { outcome: "allow" },
    });
    expect(allowed.status).toBe(200);
    expect((await hub.report(ENV_A, KEY_A2, [DEV])).status).toBe(200);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A2, DEV)))).status).toBe(200);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(403);
    const after = (await hub.call("/fleet/needs")).body.needs;
    expect(after.some((need) => need.machineKey === ENV_A)).toBe(false);
  });

  it("drops a declined key and keeps refusing it", async () => {
    expect((await hub.report(ENV_B, KEY_A, [])).status).toBe(403);
    const declined = await hub.call(`/fleet/machine-keys/${ENV_B}`, {
      method: "POST",
      headers: PAGE,
      body: { outcome: "decline" },
    });
    expect(declined.status).toBe(200);
    expect((await hub.call("/fleet/machine-keys")).body.waiting).toEqual([]);
    expect((await hub.report(ENV_B, KEY_B, [])).status).toBe(200);
  });

  it("refuses a chat report with no key", async () => {
    expect((await hub.report("env-no-key", null, [])).status).toBe(403);
  });
});

describe("#88 on the running hub, flag off (behaviour unchanged)", () => {
  let hub;
  beforeAll(async () => {
    hub = await startHub("off");
  });
  afterAll(() => hub?.stop());

  it("takes reports with no key or a changed key", async () => {
    expect((await hub.report(ENV_A, null, [DEV])).status).toBe(200);
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(200);
    expect((await hub.report(ENV_A, KEY_A2, [DEV])).status).toBe(200);
    expect((await hub.call("/fleet/machine-keys")).body.enforced).toBe(false);
  });

  it("takes a chat's write with no token or a wrong one", async () => {
    expect((await hub.create(DEV, asChat(DEV))).status).toBe(200);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_B, DEV)))).status).toBe(200);
  });

  it("puts no machine-key entry on Needs you", async () => {
    const needs = (await hub.call("/fleet/needs")).body.needs;
    expect(needs.some((need) => need.machineKey !== undefined)).toBe(false);
  });
});
