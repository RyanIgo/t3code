// Entry history on the running hub: Rigo's Feedback from his page,
// never an agent's, and the feedback counted per agent for the weekly review.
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
const OTHER = "thread:other-chat-0002";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
// What a browser on the hub's own page sends with fetch (an agent's curl or desk.mjs doesn't).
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
const items = (chat, body, headers) =>
  hubCall(`/fleet/workitems/${chat}`, { method: "POST", headers, body });
const fromChat = (chat) => ({ "x-t3-thread": chat });

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-entry-history-"));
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
  hub?.kill();
  NodeFS.rmSync(data, { recursive: true, force: true });
});

// What desk.mjs asks before it sends a card's check, and compares after.
it("says it keeps a test card's check, and answers with the check and picture it kept", async () => {
  expect((await hubCall("/fleet/whoami")).body.cardChecks).toBe(true);
  const chat = "thread:card-checks-0003";
  await items(chat, { op: "create", type: "fix", title: "Sheets", by: "agent" }, fromChat(chat));
  // A review card follows the agent's own end-to-end proof with a picture.
  const proof = {
    op: "comment",
    item: 1,
    kind: "proof",
    level: "e2e",
    text: "Rotated sheet A-101 on the preview",
    images: [`${"b".repeat(24)}.png`],
    by: "agent",
  };
  expect((await items(chat, proof, fromChat(chat))).status).toBe(200);
  const preview = "http://localhost:5293/sheets/A-101";
  const sent = {
    op: "comment",
    item: 1,
    kind: "test",
    text: "Rotate sheet A-101",
    judge: "Whether the rotated sheet reads clearly",
    build: "a1b2c3d",
    preview,
    check: { url: preview, see: ["Sheet A-101"] },
    images: [`${"a".repeat(24)}.png`],
    by: "agent",
  };
  const posted = await items(chat, sent, fromChat(chat));
  expect(posted.status).toBe(200);
  expect(posted.body.comment).toMatchObject({
    preview,
    images: sent.images,
    check: { see: ["Sheet A-101"] },
    judge: sent.judge,
  });
});

describe("entry history on the running hub", () => {
  it("takes Feedback only from Rigo's page and counts it for the agent", async () => {
    expect(
      (await items(DEV, { op: "create", title: "Search", by: "agent" }, fromChat(DEV))).status,
    ).toBe(200);
    const asked = await items(
      DEV,
      {
        op: "comment",
        item: 1,
        kind: "question",
        text: "Ship the new search to everyone?",
        options: ["Switch everyone: all users get it today", "Keep it for you: only you see it"],
        rec: "Switch everyone",
        changes: "Who sees the new search",
        type: "question",
        by: "agent",
      },
      fromChat(DEV),
    );
    expect(asked.status).toBe(200);
    const [need] = (await hubCall("/fleet/needs")).body.needs;
    expect(need.entryId).toBe(`${DEV}:q-${asked.body.comment.id}`);
    const feedback = {
      op: "entry-feedback",
      entry: need.entryId,
      kind: "fix",
      option: "Keep it for you",
      text: "Friday is too late",
    };
    // an agent can't, even claiming to be Rigo
    expect((await items(DEV, { ...feedback, by: "Rigo" }, fromChat(OTHER))).status).not.toBe(200);
    expect((await items(DEV, feedback, PAGE)).status).toBe(200);
    const [after] = (await hubCall("/fleet/needs")).body.needs;
    expect(after.rewriting).toEqual({ option: "Keep it for you", why: "Friday is too late" });
    const counts = (await hubCall("/fleet/feedback?days=7")).body;
    expect(counts.agents).toEqual([
      expect.objectContaining({ threadId: DEV, total: 1, fix: 1, respond: 0, better: 0 }),
    ]);
  });
});
