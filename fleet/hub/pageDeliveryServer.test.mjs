// A page's Send reaches the chat that published it through the hub's wakes, even after that
// chat finished, and the page can read whether it was delivered.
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
const HELPER = "helper-thread-0111";
const ENV = "env-mm-small";
const url = (path) => `http://127.0.0.1:${port}${path}`;
const json = async (path, init) => {
  const response = await fetch(url(path), { headers: HEADERS, ...init });
  return { status: response.status, body: await response.json() };
};

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-113-"));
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

const publish = async (thread) =>
  (
    await json("/fleet/artifacts", {
      method: "POST",
      body: JSON.stringify({
        kind: "html",
        title: "#111 Mockup",
        html: "<html><head></head><body>mockup</body></html>",
        ...(thread ? { thread: { environmentId: "", threadId: thread } } : {}),
      }),
    })
  ).body.id;
const submit = (id, text) =>
  json(`/fleet/artifacts/${id}/submit`, { method: "POST", body: JSON.stringify({ text }) });

describe("a page's Send reaches the chat that published it", () => {
  it("queues for the finished helper, hands it to its machine once, and records delivery", async () => {
    // The helper finished: its machine still reports it, idle.
    const report = await fetch(url("/fleet/chats"), {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({
        environmentId: ENV,
        machine: "mm-small",
        projects: [],
        threads: [{ id: HELPER, title: "#111 Mockup helper", status: "idle", archivedAt: null }],
      }),
    });
    expect(report.status).toBe(200);
    // The machine collects wakes (an empty round first).
    expect((await json(`/fleet/wake?environmentId=${ENV}`)).body.jobs).toEqual([]);

    const id = await publish(HELPER);
    const page = await (await fetch(url(`/a/${id}?plain`), { headers: HEADERS })).text();
    expect(page).toContain('"delivers":true');

    const first = await submit(id, "Mockup round 1 marks:\n- Home: Right");
    expect(first.status).toBe(200);
    expect(first.body.repeat).toBe(false);
    expect(first.body.submission.delivery).toMatchObject({
      status: "queued",
      to: { threadId: HELPER, title: "#111 Mockup helper", machine: "mm-small" },
    });
    // Five more presses within seconds: no new sends.
    for (let n = 0; n < 5; n += 1) {
      const again = await submit(id, "Mockup round 1 marks:\n- Home: Right");
      expect(again.body.repeat).toBe(true);
    }
    expect((await json(`/fleet/artifacts/${id}`)).body.submissions).toHaveLength(1);

    const { jobs } = (await json(`/fleet/wake?environmentId=${ENV}`)).body;
    const job = jobs.find((entry) => entry.id === first.body.submission.delivery.id);
    expect(job).toMatchObject({ threadId: HELPER, mode: "queue" });
    expect(job.text).toContain("- Home: Right");
    // Another machine never gets it.
    expect((await json(`/fleet/wake?environmentId=other-env`)).body.jobs).toEqual([]);

    const ack = await json("/fleet/wake/ack", {
      method: "POST",
      body: JSON.stringify({ ids: [job.id] }),
    });
    expect(ack.status).toBe(200);
    const [after] = (await json(`/fleet/artifacts/${id}`)).body.submissions;
    expect(after.delivery.status).toBe("delivered");
    expect(after.delivery.deliveredAt).toMatch(/^\d{4}-/);
    expect(
      (await json(`/fleet/wake?environmentId=${ENV}`)).body.jobs.some(
        (entry) => entry.id === job.id,
      ),
    ).toBe(false);
  });

  it("says plainly when the publishing chat can't be reached", async () => {
    const id = await publish("thread-no-machine-reports");
    const sent = await submit(id, "marks");
    expect(sent.body.submission.delivery).toMatchObject({
      status: "undeliverable",
      reason: "The chat that published this page isn't on any machine the hub can see.",
    });
    const orphan = await publish(null);
    expect((await submit(orphan, "marks")).body.submission.delivery.reason).toMatch(
      /doesn't record which chat/,
    );
  });
});
