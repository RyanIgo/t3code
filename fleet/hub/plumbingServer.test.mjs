// #91: the running hub takes the auditor's confirm or dispute on a plumbing item's agent check,
// and refuses it from any other chat.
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

const DEV = "thread:dev-thread-0001";
const AUDITOR = "thread:auditor-chat-0003";

/** A desk write to the dev thread's items, as the desk sends it from chat `from`. */
async function write(from, body) {
  const response = await fetch(`http://127.0.0.1:${port}/fleet/workitems/${DEV}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "tailscale-user-login": "rigo@example.com",
      ...(from ? { "x-t3-thread": from } : {}),
    },
    body: JSON.stringify({ by: "agent", ...body }),
  });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-91-"));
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
        // #91 sets the auditor through the raw notes; #93 closes that path (whoMayServer covers it).
        HUB_WHO_MAY: "off",
        // Not a chat-token test: tokens are off here (chatTokensServer covers them).
        HUB_CHAT_TOKENS: "off",
        HUB_GITHUB_TOKEN: "",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  // Resolves on the hub's "listening" log line; rejects if it exits first.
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

const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };

async function auditPost(from, body) {
  const response = await fetch(`http://127.0.0.1:${port}/fleet/accountability/audit`, {
    method: "POST",
    headers: { ...HEADERS, "x-t3-thread": from },
    body: JSON.stringify({ actor: from, ...body }),
  });
  return { status: response.status, body: await response.json() };
}

/** Records AUDITOR as the auditor, as `desk.mjs role auditor` does (desk notes). */
async function makeAuditor() {
  const record = await (
    await fetch(`http://127.0.0.1:${port}/fleet/desknotes`, { headers: HEADERS })
  ).json();
  const doc = record.document ? JSON.parse(record.document) : {};
  doc.schemaVersion = 1;
  doc.apps ??= {};
  doc.work = { ...doc.work, [AUDITOR]: { role: "auditor", items: [], next: null } };
  const saved = await fetch(`http://127.0.0.1:${port}/fleet/desknotes`, {
    method: "PUT",
    headers: HEADERS,
    body: JSON.stringify({ baseVersion: record.version, document: JSON.stringify(doc) }),
  });
  expect(saved.status).toBe(200);
}

describe("#91: the auditor's verdict on a plumbing check, through the hub", () => {
  it("refuses a non-auditor, then confirm passes the item auditor-confirmed", async () => {
    expect((await write(DEV, { op: "create", title: "Guard", actor: DEV })).status).toBe(200);
    expect((await write(DEV, { op: "kind", item: 1, kind: "plumbing", actor: DEV })).status).toBe(
      200,
    );
    const verified = await write(DEV, {
      op: "verify",
      item: 1,
      text: "guard refuses",
      result: "650 passed",
      build: "abc1234",
      actor: DEV,
    });
    expect(verified.status).toBe(200);
    // The dev thread can't confirm its own check.
    const self = await auditPost(DEV, { item: 1, outcome: "confirm", text: "fine" });
    expect(self.status).toBe(403);
    await makeAuditor();
    // #98: a verdict names the build it checked.
    const confirmed = await auditPost(AUDITOR, {
      item: 1,
      outcome: "confirm",
      text: "re-ran it",
      build: "abc1234",
    });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ chat: DEV, item: { status: "done" } });
    expect(confirmed.body.item.passed.by).toBe("auditor-confirmed");
    const view = await (
      await fetch(`http://127.0.0.1:${port}/fleet/workitems/${DEV}`, { headers: HEADERS })
    ).json();
    expect(view.items[0].summary.audit).toBe("confirmed");
    expect(view.activity.at(-1)).toMatchObject({ kind: "auditor", op: "audit-confirm" });
    // Nothing left awaiting: a second verdict is refused.
    expect((await auditPost(AUDITOR, { item: 1, outcome: "dispute", text: "x" })).status).toBe(400);
  });
});

describe("#99 old inbox-note pictures", () => {
  it("still serves a picture the notes link at /fleet/files, and takes no new uploads", async () => {
    NodeFS.mkdirSync(NodePath.join(data, "files"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(data, "files", "7f58d2f4b31a8f873b.png"), "png-bytes");
    const headers = { "tailscale-user-login": "rigo@example.com" };
    const got = await fetch(`http://127.0.0.1:${port}/fleet/files/7f58d2f4b31a8f873b.png`, {
      headers,
    });
    expect(got.status).toBe(200);
    expect(got.headers.get("content-type")).toBe("image/png");
    expect(await got.text()).toBe("png-bytes");
    const upload = await fetch(`http://127.0.0.1:${port}/fleet/files`, {
      method: "POST",
      headers: { ...headers, "content-type": "image/png" },
      body: "x",
    });
    expect(upload.status).not.toBe(200);
  });
});
