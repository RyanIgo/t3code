// Entry rules on the running hub: the same question from two chats is
// one Needs you entry, and Rigo's one answer reaches both chats.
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
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-entry-rules-"));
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
        HUB_FLAG_4abcd79b80d9: "on",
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

const ask = (chat, text) =>
  items(
    chat,
    {
      op: "ask-general",
      text,
      options: ["Yes: limit it to main", "No: any branch may use it"],
      type: "question",
      rec: "Yes",
      changes: "Which workflows the HP Envy runner takes",
      by: "agent",
    },
    fromChat(chat),
  );

describe("entry rules on the running hub", () => {
  it("refuses a bare Yes/No question and says what is missing", async () => {
    const bare = await items(
      DEV,
      { op: "ask-general", text: "Push?", options: ["Yes", "No"], type: "question", by: "agent" },
      fromChat(DEV),
    );
    expect(bare.status).toBe(400);
    expect(bare.body.error).toMatch(/Say what each choice does/);
  });

  it("merges the same question from two chats and answers both with one tap", async () => {
    expect((await ask(DEV, "HP Envy CI machine: limit it to main-branch workflows?")).status).toBe(
      200,
    );
    expect(
      (await ask(OTHER, "Limit the HP Envy warehouse runner to main-branch workflows?")).status,
    ).toBe(200);
    // both chats are the same repo's
    const saved = await notesWrite(PAGE, (doc) => {
      doc.workItems[DEV].app = "Warehouse";
      doc.workItems[OTHER].app = "Warehouse";
    });
    expect(saved.status).toBe(200);
    const needs = (await hubCall("/fleet/needs")).body.needs;
    expect(needs).toHaveLength(1);
    const [need] = needs;
    expect(need.alsoFrom).toHaveLength(1);
    expect(need.changes).toBe("Which workflows the HP Envy runner takes");
    const answered = await items(
      need.threadId,
      { op: "answer", item: need.item.id, question: need.question, answer: "Yes" },
      PAGE,
    );
    expect(answered.status).toBe(200);
    expect((await hubCall("/fleet/needs")).body.needs).toEqual([]);
    for (const chat of [DEV, OTHER]) {
      const view = (await hubCall(`/fleet/workitems/${chat}`)).body;
      const card = view.asks.comments.find((c) => c.kind === "question");
      expect(card.answer).toMatchObject({ text: "Yes" });
    }
  });

  it("a ticket waiting on his answer goes back to its agent the moment he gives it", async () => {
    const tickets = "/fleet/projects/Warehouse/tickets";
    const TICKET_CHAT = "thread:ticket-chat-0003";
    const post = (path, body, headers = fromChat(TICKET_CHAT)) =>
      hubCall(path, { method: "POST", headers, body });
    const made = await post(tickets, { type: "request", title: "Go-live sign-off" });
    const { id } = made.body.ticket;
    await post(`${tickets}/${id}`, { agent: TICKET_CHAT });
    const raised = await post(`${tickets}/${id}`, {
      state: "you",
      ask: {
        text: "Close the go-live ticket now?",
        options: ["Close it: it leaves the list", "Keep open: it stays until Friday"],
        rec: "Close it",
        changes: "Whether the ticket stays on the list",
      },
    });
    expect(raised.body.ticket.state).toBe("you");
    const { needs } = (await hubCall("/fleet/needs")).body;
    const need = needs.find((entry) => entry.threadId === TICKET_CHAT);
    const answered = await items(
      TICKET_CHAT,
      { op: "answer", item: need.item.id, question: need.question, answer: "Keep open" },
      PAGE,
    );
    expect(answered.status).toBe(200);
    const listed = (await hubCall(tickets)).body.tickets.find((ticket) => ticket.id === id);
    expect(listed).toMatchObject({ state: "working", waitingFor: null });
  });
});
