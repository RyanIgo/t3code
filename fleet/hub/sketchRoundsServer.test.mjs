// Sketch rounds: at most four screens a round, and marks the lead already acted on wake nobody.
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

const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };
const HELPER = "helper-thread-0217";
const ENV = "env-217";
const url = (path) => `http://127.0.0.1:${port}${path}`;
const json = async (path, init) => {
  const response = await fetch(url(path), { headers: HEADERS, ...init });
  return { status: response.status, body: await response.json() };
};

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-217-"));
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
        HUB_FLAG_a8d60581af85: "on",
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
  hub?.kill();
  NodeFS.rmSync(data, { recursive: true, force: true });
});

const screens = (n, round) =>
  `<html><head></head><body data-round="${round}">${Array.from(
    { length: n },
    (_, i) => `<section data-screen="s${i}" data-title="Screen ${i}">x</section>`,
  ).join("")}</body></html>`;
const publish = (html, id) =>
  json(id ? `/fleet/artifacts/${id}` : "/fleet/artifacts", {
    method: id ? "PUT" : "POST",
    body: JSON.stringify({
      kind: "html",
      title: "#217 Sketch",
      html,
      thread: { environmentId: "", threadId: HELPER },
    }),
  });
const submit = (id, text, round) =>
  json(`/fleet/artifacts/${id}/submit`, {
    method: "POST",
    body: JSON.stringify({ text, round }),
  });

describe("sketch rounds", () => {
  beforeAll(async () => {
    await fetch(url("/fleet/chats"), {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        environmentId: ENV,
        machine: "zbook",
        projects: [],
        threads: [{ id: HELPER, title: "#217 helper", status: "idle", archivedAt: null }],
      }),
    });
    await json(`/fleet/wake?environmentId=${ENV}`);
  });

  it("refuses a round of more than four screens", async () => {
    const refused = await publish(screens(5, 1));
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/at most 4 screens/);
    expect((await publish(screens(4, 1))).status).toBe(201);
  });

  it("shows the page the Looks good button", async () => {
    const { id } = (await publish(screens(2, 1))).body;
    const page = await (await fetch(url(`/a/${id}?plain`), { headers: HEADERS })).text();
    expect(page).toContain('"sketchRounds":true');
  });

  it("drops marks for a round the lead already moved past", async () => {
    const { id } = (await publish(screens(2, 1))).body;
    const queued = await submit(id, "Mockup round 1: Looks good, build it.", 1);
    expect(queued.body.submission.delivery.status).toBe("queued");
    // The lead publishes round 2 before the marks reached it.
    expect((await publish(screens(2, 2), id)).status).toBe(200);
    const [first] = (await json(`/fleet/artifacts/${id}`)).body.submissions;
    expect(first.delivery).toMatchObject({
      status: "dropped",
      reason: "the lead already moved on to round 2",
    });
    // A late send from a page still open on round 1 is dropped too.
    const late = await submit(id, "Mockup round 1 marks:\n- Screen 0: Change this", 1);
    expect(late.body.submission.delivery.status).toBe("dropped");
    const { jobs } = (await json(`/fleet/wake?environmentId=${ENV}`)).body;
    expect(jobs.some((job) => job.text?.includes("#217 Sketch"))).toBe(false);
    // Round 2's own marks still go.
    expect((await submit(id, "Mockup round 2 marks", 2)).body.submission.delivery.status).toBe(
      "queued",
    );
  });

  it("drops marks the lead already read", async () => {
    const { id } = (await publish(screens(1, 1))).body;
    expect((await submit(id, "Mockup round 1 marks", 1)).body.submission.delivery.status).toBe(
      "queued",
    );
    await json(`/fleet/artifacts/${id}?read=lead`);
    const [sent] = (await json(`/fleet/artifacts/${id}`)).body.submissions;
    expect(sent.delivery).toMatchObject({
      status: "dropped",
      reason: "the lead already read these marks",
    });
  });
});
