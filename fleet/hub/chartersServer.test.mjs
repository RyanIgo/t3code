// The running hub gives a charter's milestones the time agents actually ran, from its history.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, expect, it } from "vite-plus/test";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const DEV = "thread:dev-thread-0001";
const KEY = "k".repeat(43);
const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };
const cleanup = [];
afterEach(() => {
  for (const step of cleanup.splice(0)) step();
});

async function startHub(flag) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-208-"));
  NodeFS.writeFileSync(
    NodePath.join(data, "machine-keys.json"),
    JSON.stringify({ machines: { "env-1": { key: KEY, machine: "ZBook" } } }),
  );
  NodeFS.writeFileSync(
    NodePath.join(data, "model-prices.json"),
    JSON.stringify({ fetchedAt: Date.parse("2100-01-01"), document: {} }),
  );
  const port = await freePort();
  const hub = NodeChildProcess.spawn(
    process.execPath,
    [new URL("./server.mjs", import.meta.url).pathname],
    {
      env: {
        ...process.env,
        HUB_ENV: "live",
        HUB_PORT: String(port),
        HUB_CONNECTOR_PORT: String(await freePort()),
        HUB_DATA: data,
        HUB_WEB: data,
        HUB_OWNERS: "rigo@example.com",
        HUB_CHAT_TOKENS: "off",
        HUB_GITHUB_TOKEN: "",
        HUB_STORE: "sqlite",
        HUB_FLAG_16efe3dd8e0b: flag,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  cleanup.push(() => {
    hub.kill();
    NodeFS.rmSync(data, { recursive: true, force: true });
  });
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
  return {
    read: async (query) =>
      fetch(`${base}/fleet/workitems/${DEV}?${query}`, { headers: HEADERS }).then(async (r) => ({
        status: r.status,
        body: await r.json(),
      })),
    write: async (body) => {
      const response = await fetch(`${base}/fleet/workitems/${DEV}`, {
        method: "POST",
        headers: { ...HEADERS, "x-t3-thread": DEV },
        body: JSON.stringify({ by: "agent", actor: DEV, ...body }),
      });
      const answer = await response.json();
      expect(answer.error).toBeUndefined();
      return answer;
    },
    runs: async (runs) => {
      const response = await fetch(`${base}/fleet/history`, {
        method: "POST",
        headers: { ...HEADERS, authorization: `Bearer ${KEY}` },
        body: JSON.stringify({ environmentId: "env-1", machine: "ZBook", runs, moments: [] }),
      });
      expect(response.status).toBe(200);
    },
  };
}

const run = (id, threadId, startedAt, endedAt) => ({
  id,
  threadId,
  project: "precon",
  startedBy: "agent",
  startedAt: new Date(startedAt).toISOString(),
  endedAt: new Date(endedAt).toISOString(),
  status: "completed",
  model: "opus",
});

async function charterWithMilestone(hub) {
  await hub.write({
    op: "create",
    title: "Charter: Precon split",
    details: "CHARTER (feature)\nOutcome: Precon runs on its own.",
  });
  await hub.write({ op: "create", title: "M1 Where it stands", details: "Charter: #1\nwhat" });
  const { item } = await hub.write({ op: "progress", item: 2, stage: "building", text: "start" });
  const started = Date.parse(item.comments.at(-1).at);
  // Started 10 minutes before the milestone did: only the minute after its first check-in counts.
  await hub.runs([
    run("r1", DEV, started - 10 * 60_000, started + 60_000),
    run("r2", "thread:other", started, started + 60_000),
  ]);
}

it("answers each milestone's run time with the flag on", async () => {
  const hub = await startHub("on");
  await charterWithMilestone(hub);
  const { status, body } = await hub.read("charterTime=1");
  expect(status).toBe(200);
  // A run counts up to the read (its span is open until the merge), never past its own end.
  expect(Object.keys(body.agentMs)).toEqual(["2"]);
  expect(body.agentMs[2]).toBeLessThanOrEqual(60_000);
  expect((await hub.read("charterTime=2")).status).toBe(404);
});

it("reads the Work Items as before with the flag off", async () => {
  const hub = await startHub("off");
  await charterWithMilestone(hub);
  const { status, body } = await hub.read("charterTime=1");
  expect(status).toBe(200);
  expect(body.agentMs).toBeUndefined();
  expect(body.hubFlags.charterFixes).toBe(false);
});
