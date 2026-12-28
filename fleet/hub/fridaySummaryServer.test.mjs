// The running hub answers the Friday summary and lists its screen.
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

async function startHub(env = {}) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-210-"));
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
        ...env,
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
    get: async (path) =>
      fetch(`${base}${path}`, { headers: HEADERS }).then(async (r) => ({
        status: r.status,
        json: r.headers.get("content-type")?.includes("application/json") === true,
        body: await r.text(),
      })),
    history: async (runs) => {
      const response = await fetch(`${base}/fleet/history`, {
        method: "POST",
        headers: { ...HEADERS, authorization: `Bearer ${KEY}` },
        body: JSON.stringify({ environmentId: "env-1", machine: "ZBook", runs, moments: [] }),
      });
      expect(response.status).toBeLessThan(300);
    },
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
  };
}

// Any week: goals are listed whatever the days; only what moved in them changes.
const today = "2026-12-21";

it("answers a charter's goal and lists the Friday summary screen", async () => {
  const hub = await startHub();
  await hub.write({
    op: "create",
    title: "Charter: Precon split",
    details: "CHARTER (feature)\nOutcome: Precon runs on its own.",
  });
  await hub.write({
    op: "create",
    title: "Bids on their own screen",
    details: "Charter: #1\nwhat",
  });
  const answer = await hub.get(`/fleet/summary?from=${today}&to=${today}`);
  expect(answer.status).toBe(200);
  const summary = JSON.parse(answer.body);
  expect(summary.goals).toEqual([
    expect.objectContaining({
      kind: "charter",
      title: "Precon split",
      milestones: { done: 0, total: 1 },
      number: 1,
    }),
  ]);
  expect(summary.spend).toEqual(expect.objectContaining({ runs: 0, agentMs: 0 }));
  expect(summary.decisions).toEqual([]);
  const nav = JSON.parse((await hub.get("/fleet/nav")).body);
  expect(JSON.stringify(nav)).toContain("/fleet/summary");
  expect((await hub.get("/fleet/summary?from=bad&to=bad")).status).toBe(400);
});

// The agent log rides on the summary only with its release flag on.
it("adds the agent log per charter, with the run history's time on its milestone", async () => {
  const setUp = async (hub) => {
    await hub.write({
      op: "create",
      title: "Charter: Precon split",
      details: "CHARTER (feature)\nOutcome: Precon runs on its own.",
    });
    await hub.write({ op: "create", title: "M1 Bids on their own screen", details: "Charter: #1" });
    await hub.write({ op: "progress", item: 2, stage: "building", text: "on it" });
    // The run starts right after the hub stamped the check-in, so it falls in the milestone.
    const { items } = JSON.parse((await hub.get(`/fleet/workitems/${DEV}`)).body);
    const building = items
      .find((item) => item.number === 2)
      .comments.find((c) => c.text.startsWith("building:"));
    const start = Date.parse(building.at) + 1;
    await hub.history([
      {
        id: "run-1",
        threadId: DEV,
        startedBy: "person",
        startedAt: new Date(start).toISOString(),
        endedAt: new Date(start + 1).toISOString(),
        status: "completed",
        model: "opus",
      },
    ]);
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(start);
  };
  const on = await startHub({ "HUB_FLAG_b00990575d9d-ok": "on" });
  const day = await setUp(on);
  const summary = JSON.parse((await on.get(`/fleet/summary?from=${day}&to=${day}`)).body);
  expect(summary.agentLog).toEqual([
    expect.objectContaining({
      title: "Precon split",
      number: 1,
      agentMs: 1,
      rows: [expect.objectContaining({ label: "M1", agentMs: 1, outcome: "in progress" })],
    }),
  ]);
  const off = await startHub();
  const offDay = await setUp(off);
  const plain = JSON.parse((await off.get(`/fleet/summary?from=${offDay}&to=${offDay}`)).body);
  expect(plain.agentLog).toBeUndefined();
});
