// #98: the running hub with the hand-off rules on (as everywhere since batch #7) and off
// (HUB_HANDOFFS=off, the old behavior).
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

const DEV = "thread:dev-thread-0001";
const HELPER = "thread:helper-chat-0003";
const AUDITOR = "thread:auditor-chat-0005";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const PAGE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
const fromChat = (chat) => ({ "x-t3-thread": chat });

async function startHub(handoffs) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-98-"));
  const port = await freePort();
  const process_ = NodeChildProcess.spawn(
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
        HUB_HANDOFFS: handoffs,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  await new Promise((resolve, reject) => {
    const take = (chunk) => {
      output += chunk;
      if (output.includes("hub listening")) resolve();
    };
    process_.stdout.on("data", take);
    process_.stderr.on("data", take);
    process_.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${output}`)));
  });
  const call = async (path, { method = "GET", headers = {}, body } = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { "content-type": "application/json", ...LOGIN, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: response.status, body: parsed };
  };
  const items = (chat, body, headers) =>
    call(`/fleet/workitems/${chat}`, { method: "POST", headers, body });
  return {
    call,
    items,
    stop: () => {
      process_.kill();
      NodeFS.rmSync(data, { recursive: true, force: true });
    },
  };
}

/** A plumbing item #1 on the dev thread with its agent check at abc1234, and an allowed auditor. */
async function setUp(hub) {
  const ok = (answer) => {
    if (answer.status !== 200) throw new Error(JSON.stringify(answer.body));
    return answer;
  };
  ok(await hub.items(DEV, { op: "create", title: "Guard wakes", by: "agent" }, fromChat(DEV)));
  ok(await hub.items(DEV, { op: "kind", item: 1, kind: "plumbing", by: "agent" }, fromChat(DEV)));
  ok(
    await hub.items(
      DEV,
      {
        op: "verify",
        item: 1,
        text: "guard",
        result: "$ vp test run fleet → ok",
        build: "abc1234",
        by: "agent",
      },
      fromChat(DEV),
    ),
  );
  const asked = ok(
    await hub.items(AUDITOR, { op: "auditor-request", by: "agent" }, fromChat(AUDITOR)),
  );
  ok(
    await hub.items(
      AUDITOR,
      { op: "chat-ask-answer", chatAsk: asked.body.pending.id, answer: "Allow" },
      PAGE,
    ),
  );
}

const verdict = (hub, build) =>
  hub.call("/fleet/accountability/audit", {
    method: "POST",
    headers: fromChat(AUDITOR),
    body: {
      chat: DEV,
      item: 1,
      outcome: "confirm",
      text: "re-ran it",
      ...(build ? { build } : {}),
    },
  });
const finding = (hub) =>
  hub.call("/fleet/accountability/findings", {
    method: "POST",
    headers: fromChat(AUDITOR),
    body: { severity: "note", claim: "A claim", evidence: "git log", origin: "t3code#98" },
  });

describe("#98 on the running hub, flag on", () => {
  let hub;
  beforeAll(async () => {
    hub = await startHub("on");
    await setUp(hub);
  });
  afterAll(() => hub?.stop());

  it("names the standing auditor, and asking again asks Rigo nothing", async () => {
    const who = await hub.call("/fleet/accountability/auditor");
    expect(who.status).toBe(200);
    expect(who.body.thread).toBe(AUDITOR);
    const again = await hub.items(
      AUDITOR,
      { op: "auditor-request", by: "agent" },
      fromChat(AUDITOR),
    );
    expect(again.body.error ?? null).toBeNull();
    expect(again.status).toBe(200);
    expect(again.body.pending).toBeNull();
    expect(again.body.auditor).toBe(AUDITOR);
  });

  it("lets the auditor Rigo allowed file findings", async () => {
    const filed = await finding(hub);
    expect(filed.status).toBe(200);
  });

  it("takes a verdict only for the check's build", async () => {
    expect((await verdict(hub, null)).body.error).toMatch(/say which build/);
    expect((await verdict(hub, "fed9876")).body.error).toMatch(/agent check is now at abc1234/);
    const passed = await verdict(hub, "abc1234");
    expect(passed.status).toBe(200);
    expect(passed.body.item.status).toBe("done");
  });

  it("writes the merge note for a helper's progress merged, and wakes the dev thread", async () => {
    await hub.items(DEV, { op: "create", title: "Hub side", by: "agent" }, fromChat(DEV));
    const building = await hub.items(
      DEV,
      { op: "progress", item: 2, stage: "building", text: "go", by: "agent" },
      fromChat(HELPER),
    );
    expect(building.status).toBe(200);
    const merged = await hub.items(
      DEV,
      {
        op: "progress",
        item: 2,
        stage: "merged",
        text: "abc1234def: hub side; vp test",
        by: "agent",
      },
      fromChat(HELPER),
    );
    expect(merged.status).toBe(200);
    expect(merged.body.comment.text).toBe(
      "Merged into the dev branch at abc1234def: hub side; vp test",
    );
    const view = (await hub.call(`/fleet/workitems/${DEV}`)).body;
    const two = view.items.find((entry) => entry.number === 2);
    expect(two.progress.stage).toBe("merged");
    expect(JSON.stringify(view.activity)).toMatch(/woke the dev thread: helper merged/);
  });

  it("lists the batches already waiting on Rigo for the end-of-turn check", async () => {
    const asks = await hub.call(`/fleet/asks/${DEV}`);
    expect(asks.status).toBe(200);
    expect(asks.body.batches).toEqual([]);
    // #177: the end-of-turn check also learns which items have test cards waiting.
    expect(Array.isArray(asks.body.cards)).toBe(true);
    expect(asks.body.parent).toBeUndefined();
  });
});

describe("#98 on the running hub, flag off", () => {
  let hub;
  beforeAll(async () => {
    hub = await startHub("off");
    await setUp(hub);
  });
  afterAll(() => hub?.stop());

  it("keeps everything as it was", async () => {
    expect((await hub.call("/fleet/accountability/auditor")).status).not.toBe(200);
    // The allowed auditor still can't file (the gap stays until the flag is on).
    expect((await finding(hub)).status).toBe(400);
    expect((await hub.call(`/fleet/asks/${DEV}`)).body.batches).toBeUndefined();
    // A verdict without a build counts.
    expect((await verdict(hub, null)).status).toBe(200);
  });
});
