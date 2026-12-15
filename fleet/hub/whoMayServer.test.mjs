// #93: the running hub, with the who-may-do-what rules on (on everywhere since batch #4;
// HUB_WHO_MAY=on here): Rigo only from his page, the raw notes write
// guarded, the auditor set by Rigo, machine updates gated on an approved batch.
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

/** A raw notes write that changes the document with `edit`, as desk.mjs changeNotes does. */
async function notesWrite(headers, edit) {
  const record = (await hubCall("/fleet/desknotes")).body;
  const doc = record.document ? JSON.parse(record.document) : {};
  doc.schemaVersion = 1;
  doc.sprintGoals ??= {};
  doc.sprintNotes ??= {};
  doc.work ??= {};
  doc.apps ??= {};
  edit(doc);
  return hubCall("/fleet/desknotes", {
    method: "PUT",
    headers,
    body: { baseVersion: record.version, document: JSON.stringify(doc) },
  });
}

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-93-"));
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

describe("#93: who may do what, on the running hub", () => {
  it("treats a write without by:agent as an agent's unless it comes from Rigo's page", async () => {
    const created = await items(DEV, { op: "create", title: "Header", by: "agent" }, fromChat(DEV));
    expect(created.status).toBe(200);
    // Claiming to be Rigo in the body changes nothing: no page, no Rigo.
    const forged = await items(DEV, { op: "status", item: 1, status: "done", by: "Rigo" });
    expect(forged.status).toBe(400);
    expect(forged.body.error).toMatch(/only Rigo marks an item Done/);
    // The hub's page with a chat's header is still that chat.
    const pageWithChat = await items(
      DEV,
      { op: "status", item: 1, status: "done", by: "Rigo" },
      { ...PAGE, ...fromChat(DEV) },
    );
    expect(pageWithChat.status).toBe(400);
    // His page (no password set yet) is Rigo.
    const rigo = await items(DEV, { op: "status", item: 1, status: "done", by: "Rigo" }, PAGE);
    expect(rigo.status).toBe(200);
  });

  it("turns the dev thread's delete into an Allow ask and runs it on Rigo's Allow", async () => {
    await items(DEV, { op: "create", title: "Footer", by: "agent" }, fromChat(DEV));
    const asked = await items(
      DEV,
      { op: "remove", item: 2, by: "agent", why: "It was filed twice." },
      fromChat(DEV),
    );
    expect(asked.status).toBe(200);
    expect(asked.body.pending.text).toBe("Allow? Delete #2 Footer");
    const answer = await items(
      DEV,
      { op: "chat-ask-answer", chatAsk: asked.body.pending.id, answer: "Allow" },
      PAGE,
    );
    expect(answer.status).toBe(200);
    const list = (await hubCall(`/fleet/workitems/${DEV}`)).body;
    expect(list.items.map((item) => item.number)).not.toContain(2);
  });

  it("asks Rigo when it can't check a live or revert proof", async () => {
    await items(DEV, { op: "create", title: "Schema", by: "agent" }, fromChat(DEV));
    const marked = await items(
      DEV,
      {
        op: "flag",
        item: 3,
        reverted: true,
        revert: "abc1234",
        by: "agent",
        why: "The change broke sign-in.",
      },
      fromChat(DEV),
    );
    expect(marked.status).toBe(200);
    expect(marked.body.pending.text).toBe("Allow? Mark #3 Schema reverted");
    const { needs } = (await hubCall("/fleet/needs")).body;
    const ask = needs.find((entry) => entry.chatAsk === marked.body.pending.id);
    expect(ask.why).toMatch(/couldn't check it against git itself/);
    expect(ask.why).toMatch(/this chat's record names no repo/);
  });

  it("refuses the raw notes write for Work Items, others' roles and the auditor", async () => {
    const items = await notesWrite(fromChat(OTHER), (doc) => {
      doc.workItems[DEV].items = [];
    });
    expect(items.status).toBe(403);
    expect(items.body.error).toMatch(/workItems/);
    const auditor = await notesWrite(fromChat(OTHER), (doc) => {
      doc.work[OTHER] = { role: "auditor", items: [] };
    });
    expect(auditor.status).toBe(403);
    expect(auditor.body.error).toMatch(/Rigo sets the auditor/);
    const others = await notesWrite(fromChat(OTHER), (doc) => {
      doc.work[DEV] = { role: "helper", items: [] };
    });
    expect(others.status).toBe(403);
    const own = await notesWrite(fromChat(OTHER), (doc) => {
      doc.work[OTHER] = { role: "support", app: "x", items: [] };
    });
    expect(own.status).toBe(200);
  });

  it("makes a chat the auditor only once Rigo allows it", async () => {
    const check = () =>
      hubCall("/fleet/accountability/audit", {
        method: "POST",
        headers: fromChat(OTHER),
        body: { chat: DEV, item: 1, outcome: "confirm", text: "re-ran it" },
      });
    const asked = await items(
      OTHER,
      { op: "auditor-request", by: "agent", why: "The dev thread needs an auditor." },
      fromChat(OTHER),
    );
    expect(asked.body.pending.text).toBe("Allow? Make this chat the auditor");
    expect((await check()).status).toBe(403);
    await items(
      OTHER,
      { op: "chat-ask-answer", chatAsk: asked.body.pending.id, answer: "Allow" },
      PAGE,
    );
    // Now it's the auditor: past the role check (item #1 has no check waiting, so a 400).
    const after = await check();
    expect(after.status).toBe(400);
    expect(after.body.error).toMatch(/no agent check awaiting audit/);
  });

  it("asks machines to update only under an approved batch of the caller's", async () => {
    const agent = await hubCall("/fleet/updates/request", {
      method: "POST",
      headers: fromChat(DEV),
    });
    expect(agent.status).toBe(403);
    expect(agent.body.error).toMatch(/release batch/);
    const unknown = await hubCall("/fleet/updates/install?batch=nope", {
      method: "POST",
      headers: fromChat(DEV),
      body: { machines: ["m1"] },
    });
    expect(unknown.status).toBe(403);
    const rigo = await hubCall("/fleet/updates/request", { method: "POST", headers: PAGE });
    expect(rigo.status).toBe(200);
  });
});
