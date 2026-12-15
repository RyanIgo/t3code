// An agent's short title on the running hub: set from Rigo's page or by a chat, shown on the
// repo's roster with who set it, capped, cleared by an empty title.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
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
let proxy;
let port;
let data;
let output = "";

const AGENT_CHAT = "thread:dev-front-0001";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const PAGE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

async function hubCall(path, { method = "GET", headers = {}, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { "content-type": "application/json", ...LOGIN, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
const setTitle = (title, headers) =>
  hubCall(`/fleet/records/${encodeURIComponent("Dev platform")}/frontend/title`, {
    method: "POST",
    headers,
    body: { title },
  });
const rosterTitle = async (role) => {
  const home = (await hubCall("/fleet/home")).body;
  const repo = home.repos.find((entry) => entry.app === "Dev platform");
  return repo?.roster.find((agent) => agent.role === role)?.title ?? null;
};

// The desk reaches the hub through Tailscale, which adds the login; this stands in for it.
async function startProxy() {
  const proxyPort = await freePort();
  proxy = NodeHttp.createServer((req, res) => {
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
  return `http://127.0.0.1:${proxyPort}`;
}

const DESK = new URL("../skills/dev-desk/desk.mjs", import.meta.url).pathname;
const desk = (hubUrl, thread, args) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      process.execPath,
      [DESK, ...args],
      {
        env: {
          ...process.env,
          T3CODE_THREAD_ID: thread,
          T3_FLEET_HUB_URL: hubUrl,
          T3CODE_HUB_TOKEN: "",
        },
      },
      (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr }),
    );
  });

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-158-"));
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
        HUB_WHO_MAY: "on",
        // Not a chat-token test: tokens are off here (chatTokensServer covers them).
        HUB_CHAT_TOKENS: "off",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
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
  proxy?.close();
  hub?.kill();
  NodeFS.rmSync(data, { recursive: true, force: true });
});

describe("#158: an agent's title on the running hub", () => {
  it("takes a title from a chat, then from Rigo's page, and shows it on the roster", async () => {
    // The repo exists once it has a page.
    await hubCall(`/fleet/projects/${encodeURIComponent("Dev platform")}`, {
      method: "POST",
      headers: PAGE,
      body: { vision: "The fleet" },
    });
    const fromAgent = await setTitle("Answer card at phone width", { "x-t3-thread": AGENT_CHAT });
    expect(fromAgent.status).toBe(200);
    expect(fromAgent.body.title).toMatchObject({
      text: "Answer card at phone width",
      by: AGENT_CHAT,
    });
    expect(await rosterTitle("frontend")).toMatchObject({ text: "Answer card at phone width" });

    const fromRigo = await setTitle("Agent cards: badge and title", PAGE);
    expect(fromRigo.body.title).toMatchObject({ text: "Agent cards: badge and title", by: "rigo" });
    expect(await rosterTitle("frontend")).toMatchObject({ by: "rigo" });
    expect(await rosterTitle("developer")).toBeNull();
  });

  it("refuses a long title and an unknown agent, and clears with an empty one", async () => {
    const long = await setTitle("x".repeat(61), PAGE);
    expect(long.status).toBe(400);
    expect(long.body.error).toMatch(/60 characters/);
    const wrong = await hubCall("/fleet/records/Dev%20platform/support/title", {
      method: "POST",
      headers: PAGE,
      body: { title: "Hot fix" },
    });
    expect(wrong.status).toBe(400);
    const cleared = await setTitle("", PAGE);
    expect(cleared.status).toBe(200);
    expect(cleared.body.title).toBeNull();
    expect(await rosterTitle("frontend")).toBeNull();
  });
});

describe("#158: the desk's agent title command", () => {
  it("sets the title of the repo agent the chat is, or its dev thread's from a helper", async () => {
    const hubUrl = await startProxy();
    const app = encodeURIComponent("Dev platform");
    const role = await hubCall(`/fleet/projects/${app}/agents/${encodeURIComponent(AGENT_CHAT)}`, {
      method: "POST",
      headers: PAGE,
      body: { role: "frontend" },
    });
    expect(role.status).toBe(200);
    const set = await desk(hubUrl, AGENT_CHAT, ["agent", "title", "One list everywhere"]);
    expect(set.stderr).toBe("");
    expect(set.stdout).toMatch(/Dev platform frontend: title is now "One list everywhere"/);
    expect(await rosterTitle("frontend")).toMatchObject({
      text: "One list everywhere",
      by: AGENT_CHAT,
    });

    const usage = await desk(hubUrl, AGENT_CHAT, ["agent", "title"]);
    expect(usage.code).toBe(1);
    expect(usage.stderr).toMatch(/Usage: node desk.mjs agent title/);

    const stranger = await desk(hubUrl, "thread:no-role-chat-0009", ["agent", "title", "Whatever"]);
    expect(stranger.code).toBe(1);
    expect(stranger.stderr).toMatch(/isn't a repo agent or its helper/);
  });
});
