// POST /fleet/work/:thread on a running hub: behind its flag, sender-checked, and saved.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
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

const OWN = "thread:helper-chat-0170";
const OTHER = "thread:dev-thread-0170";
const DESK = new URL("../skills/dev-desk/desk.mjs", import.meta.url).pathname;
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const hubs = [];

// The desk reaches the hub through Tailscale, which adds the login; this stands in for it.
async function startProxy(port) {
  const proxyPort = await freePort();
  const proxy = NodeHttp.createServer((req, res) => {
    const upstream = NodeHttp.request(
      {
        host: "127.0.0.1",
        port,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, ...LOGIN },
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    req.pipe(upstream);
  });
  await new Promise((resolve) => proxy.listen(proxyPort, "127.0.0.1", resolve));
  return { proxy, url: `http://127.0.0.1:${proxyPort}` };
}

async function startHub(env) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-170-"));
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
  hub.act = async (thread, body, from = OWN) => {
    const response = await fetch(`${hub.url}/fleet/work/${encodeURIComponent(thread)}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...LOGIN,
        ...(from ? { "x-t3-thread": from } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  hub.work = async () => {
    const record = await (await fetch(`${hub.url}/fleet/desknotes`, { headers: LOGIN })).json();
    return JSON.parse(record.document ?? "{}").work ?? {};
  };
  const { proxy, url: deskUrl } = await startProxy(port);
  hub.proxy = proxy;
  /** desk.mjs run as chat OWN against this hub, through the login proxy. */
  hub.desk = (args) =>
    new Promise((resolve) => {
      NodeChildProcess.execFile(
        process.execPath,
        [DESK, ...args],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            T3CODE_THREAD_ID: OWN,
            T3CODE_HUB_TOKEN: "",
            T3_FLEET_HUB_URL: deskUrl,
          },
        },
        (error, stdout, stderr) =>
          resolve({ status: error ? (error.code ?? 1) : 0, stdout, stderr }),
      );
    });
  return hub;
}

afterAll(() => {
  for (const hub of hubs) {
    hub.child.kill();
    hub.proxy?.close();
    NodeFS.rmSync(hub.data, { recursive: true, force: true });
  }
});

describe("#170: POST /fleet/work/:thread, flag on", () => {
  it("sets the chat's own role and card line", async () => {
    const hub = await startHub({ HUB_FLAG_e66deffec568: "on" });
    const role = await hub.act(OWN, { op: "role", role: "helper", parent: OTHER });
    expect(role.status).toBe(200);
    expect(role.body.work).toMatchObject({ role: "helper", parent: OTHER });
    expect((await hub.act(OWN, { op: "set", field: "on", value: "P5" })).status).toBe(200);
    expect((await hub.work())[OWN]).toMatchObject({ role: "helper", parent: OTHER, on: "P5" });

    // Each refusal, and nothing saved by it.
    const other = await hub.act(OTHER, { op: "role", role: "helper" });
    expect(other.status).toBe(403);
    expect(other.body.error).toMatch(/only its own entry/);
    const auditor = await hub.act(OWN, { op: "role", role: "auditor" });
    expect(auditor.status).toBe(403);
    expect(auditor.body.error).toMatch(/Rigo sets the auditor/);
    const waiting = await hub.act(OWN, { op: "set", field: "waiting", value: "your call" });
    expect(waiting.status).toBe(403);
    expect(waiting.body.error).toMatch(/retired/);
    const ask = await hub.act(OWN, { op: "set", field: "ask", value: "Should I?" });
    expect(ask.status).toBe(403);
    expect(ask.body.error).toMatch(/goes on his list/);
    expect((await hub.act(OWN, { op: "set", field: "next", value: "x" })).status).toBe(400);
    const work = await hub.work();
    expect(work[OTHER]).toBeUndefined();
    expect(work[OWN]).toMatchObject({ role: "helper" });
    expect(work[OWN].waitingOnRigo).toBeUndefined();
    expect(work[OWN].ask).toBeUndefined();

    // desk.mjs uses the route: no whole-notes PUT logged for its role and "on" commands.
    const before = hub.output.split("desknotes put").length;
    const desk = await hub.desk(["on", "testing", "P5"]);
    expect(desk.stderr).toBe("");
    expect(desk.stdout).toMatch(/on: testing P5/);
    expect((await hub.desk(["role", "helper", "--parent", OTHER])).status).toBe(0);
    expect((await hub.work())[OWN]).toMatchObject({ on: "testing P5", role: "helper" });
    expect(hub.output.split("desknotes put").length).toBe(before);
  });
});

describe("#170: flag off", () => {
  it("answers 404, and desk.mjs falls back to the whole-notes save, logged with its sender", async () => {
    const hub = await startHub({ HUB_FLAG_e66deffec568: "off" });
    expect((await hub.act(OWN, { op: "set", field: "on", value: "x" })).status).toBe(404);
    // A real hub's notes always hold apps; a fresh one's whole-notes save needs them.
    const { version, document } = await (
      await fetch(`${hub.url}/fleet/desknotes`, { headers: LOGIN })
    ).json();
    const seeded = await fetch(`${hub.url}/fleet/desknotes`, {
      method: "PUT",
      headers: { "content-type": "application/json", ...LOGIN },
      body: JSON.stringify({
        baseVersion: version,
        document: JSON.stringify({ ...JSON.parse(document ?? "{}"), apps: {} }),
      }),
    });
    expect(seeded.status).toBe(200);
    const desk = await hub.desk(["on", "fallback"]);
    expect(desk.stderr).toBe("");
    expect((await hub.work())[OWN]).toMatchObject({ on: "fallback" });
    // The seed above is the first logged save; the desk's is the last.
    const line = hub.output
      .split("\n")
      .filter((entry) => entry.includes("desknotes put"))
      .at(-1);
    expect(line).toContain(OWN);
    expect(line).toContain("dev-desk/work-actions");
  });
});

describe("#170: chat tokens on", () => {
  it("refuses a chat that sends no token, as chatTrustError does", async () => {
    const hub = await startHub({ HUB_FLAG_e66deffec568: "on", HUB_CHAT_TOKENS: "on" });
    const answer = await hub.act(OWN, { op: "set", field: "on", value: "x" });
    expect(answer.status).toBe(403);
    expect((await hub.work())[OWN]).toBeUndefined();
  });
});

describe("#170: a hub older than the route", () => {
  it("answers POST with 405 text; desk.mjs falls back to the whole-notes save", async () => {
    const saved = [];
    let version = 3;
    const old = NodeHttp.createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        if (req.url === "/fleet/desknotes" && req.method === "GET") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ version, document: JSON.stringify({ apps: {}, work: {} }) }));
        } else if (req.url === "/fleet/desknotes" && req.method === "PUT") {
          saved.push(JSON.parse(JSON.parse(raw).document));
          version += 1;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ version }));
        } else {
          res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
          res.end("Method not allowed");
        }
      });
    });
    await new Promise((resolve) => old.listen(0, "127.0.0.1", resolve));
    try {
      const result = await new Promise((resolve) => {
        NodeChildProcess.execFile(
          process.execPath,
          [DESK, "on", "older hub"],
          {
            encoding: "utf8",
            env: {
              ...process.env,
              T3CODE_THREAD_ID: OWN,
              T3CODE_HUB_TOKEN: "",
              T3_FLEET_HUB_URL: `http://127.0.0.1:${old.address().port}`,
            },
          },
          (error, stdout, stderr) => resolve({ error, stdout, stderr }),
        );
      });
      expect(result.stderr).toBe("");
      expect(saved.at(-1).work[OWN]).toMatchObject({ on: "older hub" });
    } finally {
      old.close();
    }
  });
});
