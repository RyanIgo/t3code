// The running hub takes a machine's history under that machine's key only, and reports it.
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

const KEY = "k".repeat(43);
const cleanup = [];
afterEach(() => {
  for (const step of cleanup.splice(0)) step();
});

async function startHub(flag, progress = "off") {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-199-"));
  NodeFS.writeFileSync(
    NodePath.join(data, "machine-keys.json"),
    JSON.stringify({ machines: { "env-1": { key: KEY, machine: "ZBook" } } }),
  );
  // A price list that never gets old, so nothing is fetched.
  NodeFS.writeFileSync(
    NodePath.join(data, "model-prices.json"),
    JSON.stringify({
      fetchedAt: Date.parse("2100-01-01"),
      document: { opus5: { input_cost_per_token: 1e-3, output_cost_per_token: 1e-2 } },
    }),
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
        HUB_GUESTS: "guest@example.com",
        HUB_GITHUB_TOKEN: "",
        HUB_STORE: "sqlite",
        HUB_FLAG_3dcde989e8f9: flag,
        HUB_FLAG_fc1c298a81dd: progress,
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
  return (path, { key, body, login = "rigo@example.com" } = {}) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        "tailscale-user-login": login,
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
}

const MACHINE = { environmentId: "env-1", machine: "ZBook" };
const history = {
  ...MACHINE,
  runs: [
    {
      id: "run-1",
      threadId: "thread:dev-0001",
      project: "precon",
      startedBy: "person",
      startedAt: "2026-12-10T15:00:00.000Z",
      endedAt: "2026-12-10T15:20:00.000Z",
      status: "completed",
      model: "opus",
      inputTokens: 10,
      outputTokens: 2,
    },
  ],
  moments: [],
};

it("takes history only from a machine it knows, and shows it only to the owner", async () => {
  const ask = await startHub("on");
  const other = { ...history, environmentId: "env-2" };
  expect((await ask("/fleet/history", { key: KEY, body: other })).status).toBe(403);
  expect((await ask("/fleet/history", { key: "x".repeat(43), body: history })).status).toBe(403);
  expect((await ask("/fleet/history", { body: history })).status).toBe(403);
  expect((await ask("/fleet/history", { key: KEY, body: {} })).status).toBe(400);
  const saved = await ask("/fleet/history", { key: KEY, body: history });
  expect(await saved.json()).toEqual({ saved: 1 });
  const path = "/fleet/history?from=2026-12-10&to=2026-12-10";
  expect(await (await ask(path)).json()).toMatchObject({
    timeZone: "America/New_York",
    totals: { runs: 1, agentRunTimeSumMs: 20 * 60_000 },
    repos: [{ app: "precon", runs: 1 }],
  });
  expect((await ask(path, { login: "guest@example.com" })).status).toBe(403);
  expect((await ask("/fleet/history?from=x")).status).toBe(400);
});

it("has no history route and keeps nothing while the flag is off", async () => {
  const ask = await startHub("off");
  const answer = await ask("/fleet/history", { key: KEY, body: history });
  expect(await answer.text()).not.toContain("saved");
});

it("the Progress page is in the nav and its cost priced only with its flag on", async () => {
  const path = "/fleet/history?from=2026-12-10&to=2026-12-10";
  const body = { ...history, runs: [{ ...history.runs[0], model: "opus5" }] };
  const on = await startHub("on", "on");
  await on("/fleet/history", { key: KEY, body });
  const { items } = await (await on("/fleet/nav")).json();
  expect(items.map(({ id }) => id)).toContain("progress");
  const report = await (await on(path)).json();
  expect(report.totals.costUsd).toBeCloseTo(0.03);
  expect(report.machines).toMatchObject([{ machine: "ZBook", runs: 1 }]);
  const off = await startHub("on", "off");
  await off("/fleet/history", { key: KEY, body });
  const nav = await (await off("/fleet/nav")).json();
  expect(nav.items.map(({ id }) => id)).not.toContain("progress");
  expect((await (await off(path)).json()).totals.costUsd).toBeNull();
});
