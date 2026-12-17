// On the running hub, a plumbing item passes on its check and joins the next release at once.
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

async function startHub() {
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
  it("passes a checked item at once, and the unchecked one waits", async () => {
    const running = await startHub();
    for (const item of [1, 2]) {
      await running.write({ op: "create", title: `Guard ${item}` });
      await running.write({ op: "kind", item, kind: "plumbing" });
    }
    const answer = await running.write({
      op: "verify",
      item: 1,
      text: "guard refuses",
      result: "650 passed",
      build: "abc1234",
    });
    expect(answer.item).toMatchObject({ status: "done", passed: { by: "agent-checked" } });
    const view = await running.view();
    expect(view.nextRelease.items).toEqual([1]);
    expect(view.items.find((entry) => entry.number === 1).summary.audit).toBe("checked");
  });
});
