// On the running hub, a check recorded while the auditor still had to confirm it counts as
// passed once the flag is on, and a new check passes its item at once.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

const DEV = "thread:dev-thread-0001";
const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-197-"));
let hub = null;

async function startHub(flag) {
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
        HUB_CHAT_TOKENS: "off",
        HUB_GITHUB_TOKEN: "",
        HUB_FLAG_2454a4876a08: flag,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  hub = child;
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
  const url = `http://127.0.0.1:${port}/fleet/workitems/${DEV}`;
  return {
    view: async () => (await fetch(url, { headers: HEADERS })).json(),
    write: async (body) => {
      const response = await fetch(url, {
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

const stopHub = () =>
  new Promise((resolve) => {
    if (!hub) return resolve();
    hub.once("exit", resolve);
    hub.kill();
    hub = null;
  });

afterEach(async () => {
  await stopHub();
  NodeFS.rmSync(data, { recursive: true, force: true });
});

describe("#197: the auditor no longer holds up a release, through the hub", () => {
  it("passes a waiting check at the flag's first start, and a new one at once", async () => {
    const check = (item) => ({
      op: "verify",
      item,
      text: "guard refuses",
      result: "650 passed",
      build: "abc1234",
    });
    const before = await startHub("off");
    for (const item of [1, 2]) {
      await before.write({ op: "create", title: `Guard ${item}` });
      await before.write({ op: "kind", item, kind: "plumbing" });
    }
    await before.write(check(1));
    const waiting = await before.view();
    expect(waiting.items.find((entry) => entry.number === 1).summary.audit).toBe("awaiting");
    expect(waiting.nextRelease.items).toEqual([]);
    await stopHub();

    const after = await startHub("on");
    expect((await after.view()).nextRelease.items).toEqual([1]);
    const answer = await after.write(check(2));
    expect(answer.item).toMatchObject({ status: "done", passed: { by: "agent-checked" } });
    const view = await after.view();
    expect(view.nextRelease.items.toSorted()).toEqual([1, 2]);
    expect(view.items.map((entry) => entry.summary.audit)).toEqual(["checked", "checked"]);
  });
});
