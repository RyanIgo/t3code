// A preview hub copies a chat it doesn't have from the live hub, read-only, for a review about it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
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

const CHARTER = "thread:charter-chat-0217";
const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };
const hubs = [];

async function startHub(env) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-217-copy-"));
  const port = await freePort();
  const hub = NodeChildProcess.spawn(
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
        HUB_CHAT_TOKENS: "off",
        HUB_WHO_MAY: "off",
        HUB_GITHUB_TOKEN: "",
        HUB_STORE: "sqlite",
        HUB_FLAG_a8d60581af85: "on",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  hubs.push({ hub, data });
  let output = "";
  await new Promise((resolve, reject) => {
    const take = (chunk) => {
      output += chunk;
      if (output.includes("hub listening")) resolve();
    };
    hub.stdout.on("data", take);
    hub.stderr.on("data", take);
    hub.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${output}`)));
  });
  const base = `http://127.0.0.1:${port}`;
  const json = async (path, init) => {
    const response = await fetch(`${base}${path}`, { headers: HEADERS, ...init });
    return { status: response.status, body: await response.json() };
  };
  return { base, json };
}

/** `tailscale serve` in front of the live hub: it adds the caller's login, as on the tailnet. */
async function serveWithLogin(target) {
  const port = await freePort();
  const server = NodeHttp.createServer((req, res) => {
    const upstream = NodeHttp.request(
      `${target}${req.url}`,
      {
        method: req.method,
        headers: { ...req.headers, "tailscale-user-login": "rigo@example.com" },
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    req.pipe(upstream);
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  hubs.push({ close: () => server.close() });
  return `http://127.0.0.1:${port}`;
}

let live;
let preview;
beforeAll(async () => {
  live = await startHub({ HUB_ENV: "live" });
  preview = await startHub({
    HUB_ENV: "preview",
    HUB_MIRROR_CHATS_FROM: await serveWithLogin(live.base),
  });
  const made = await live.json(`/fleet/workitems/${encodeURIComponent(CHARTER)}`, {
    method: "POST",
    headers: { ...HEADERS, "x-t3-thread": CHARTER },
    body: JSON.stringify({
      by: "agent",
      actor: CHARTER,
      op: "create",
      type: "feature",
      title: "Charter: Precon split",
    }),
  });
  expect(made.body.error).toBeUndefined();
});

afterAll(() => {
  for (const { hub, data, close } of hubs) {
    close?.();
    hub?.kill();
    if (data) NodeFS.rmSync(data, { recursive: true, force: true });
  }
});

it("copies a chat from the live hub into the preview, read-only", async () => {
  const path = `/fleet/workitems/${encodeURIComponent(CHARTER)}`;
  expect((await preview.json(path)).body.items ?? []).toHaveLength(0);
  const copied = await preview.json("/fleet/preview/copy-chat", {
    method: "POST",
    body: JSON.stringify({ threadId: CHARTER }),
  });
  expect(copied).toMatchObject({ status: 200, body: { items: 1, readOnly: true } });
  const read = await preview.json(path);
  expect(read.body.items.map((item) => item.title)).toEqual(["Charter: Precon split"]);
  expect(read.body.notice).toMatch(/read-only copy from the live hub/);
  const write = await preview.json(path, {
    method: "POST",
    headers: { ...HEADERS, "x-t3-thread": CHARTER },
    body: JSON.stringify({ by: "agent", actor: CHARTER, op: "create", type: "fix", title: "x" }),
  });
  expect(write.status).toBe(403);
});

it("says so when the live hub has no such chat, and the live hub never copies", async () => {
  const missing = await preview.json("/fleet/preview/copy-chat", {
    method: "POST",
    body: JSON.stringify({ threadId: "thread:nobody-here-01" }),
  });
  expect(missing.status).toBe(404);
  const onLive = await live.json("/fleet/preview/copy-chat", {
    method: "POST",
    body: JSON.stringify({ threadId: CHARTER }),
  });
  expect(onLive.status).toBe(404);
});
