// GET /fleet/work/:thread on a running hub: behind its flag, own entry only, token-checked.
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

const OWN = "thread:helper-chat-0173";
const LEAD = "thread:dev-thread-0173";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const FLAG = "HUB_FLAG_120382a451b8";
const hubs = [];

async function startHub(env, { seed = true } = {}) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-173-"));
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
        HUB_CHAT_TOKENS: "off",
        HUB_FLAG_e66deffec568: "on",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const hub = { child, data, port, output: "", url: `http://127.0.0.1:${port}` };
  hubs.push(hub);
  await new Promise((resolve, reject) => {
    const take = (chunk) => {
      hub.output += chunk;
      if (hub.output.includes("hub listening")) resolve();
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${hub.output}`)));
  });
  hub.read = async (thread, from = OWN) => {
    const response = await fetch(`${hub.url}/fleet/work/${encodeURIComponent(thread)}`, {
      headers: { ...LOGIN, ...(from ? { "x-t3-thread": from } : {}) },
    });
    return { status: response.status, body: await response.json() };
  };
  // Each chat sets its own entry through the small work actions (a whole-notes PUT may not set roles).
  const act = async (thread, body) => {
    const response = await fetch(`${hub.url}/fleet/work/${encodeURIComponent(thread)}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...LOGIN, "x-t3-thread": thread },
      body: JSON.stringify(body),
    });
    if (response.status !== 200) throw new Error(`seed failed: ${response.status}`);
  };
  if (seed) {
    await act(OWN, { op: "role", role: "helper", parent: LEAD });
    await act(OWN, { op: "set", field: "on", value: "P8" });
    await act(LEAD, { op: "role", role: "developer", app: "demo" });
    await act(LEAD, { op: "set", field: "on", value: "lead's own line" });
  }
  return hub;
}

afterAll(() => {
  for (const hub of hubs) {
    hub.child.kill();
    NodeFS.rmSync(hub.data, { recursive: true, force: true });
  }
});

describe("#173: GET /fleet/work/:thread, flag on", () => {
  it("gives a chat its own entry and its parent's role and app, nothing more", async () => {
    const hub = await startHub({ [FLAG]: "on" });
    const own = await hub.read(OWN);
    expect(own.status).toBe(200);
    expect(own.body).toEqual({
      thread: OWN,
      work: expect.objectContaining({ role: "helper", parent: LEAD, on: "P8" }),
      parent: { thread: LEAD, role: "developer", app: "demo" },
    });
    expect(JSON.stringify(own.body)).not.toContain("lead's own line");
  });

  it("refuses another chat's entry and a request from no chat; Rigo's hub page reads any", async () => {
    const hub = await startHub({ [FLAG]: "on" });
    const other = await hub.read(LEAD, OWN);
    expect(other.status).toBe(403);
    expect(other.body.error).toMatch(/only its own entry/);
    expect((await hub.read(LEAD, null)).status).toBe(403);
    const rigo = await fetch(`${hub.url}/fleet/work/${encodeURIComponent(LEAD)}`, {
      headers: { ...LOGIN, "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" },
    }).then(async (response) => ({ status: response.status, body: await response.json() }));
    expect(rigo.status).toBe(200);
    expect(rigo.body.work).toMatchObject({ role: "developer", app: "demo" });
  });

  it("refuses a chat that sends no token while chat tokens are on", async () => {
    const hub = await startHub({ [FLAG]: "on", HUB_CHAT_TOKENS: "on" }, { seed: false });
    expect((await hub.read(OWN)).status).toBe(403);
  });
});

describe("#173: flag off", () => {
  it("answers 404, so desk.mjs falls back to the whole-notes GET", async () => {
    const hub = await startHub({ [FLAG]: "off" });
    const answer = await hub.read(OWN);
    expect(answer.status).toBe(404);
    expect(answer.body.error).toBe("not-on");
  });
});
