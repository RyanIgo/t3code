// The hub page's lean Work Items list and its "only what changed" re-reads, on their own and
// on a running hub (old callers still get the whole list).
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

import { WHOLE_ITEMS_MAX } from "./leanRules.mjs";
import {
  createReadMemory,
  fullIds,
  deltaOf,
  leanItem,
  leanView,
  listPatch,
  pageRead,
  viewHashes,
} from "./itemsDelta.mjs";

const comment = (id, extra) => ({
  id,
  at: `2026-12-15T10:0${id.length}:00Z`,
  by: "agent",
  kind: "note",
  text: "x".repeat(200),
  ...extra,
});

describe("leanItem", () => {
  it("drops a finished item's history but keeps what screens still read", () => {
    const item = {
      id: "a",
      status: "done",
      rigoSeenAt: "2026-12-15T10:05:00Z",
      comments: [
        comment("1", { at: "2026-12-15T10:01:00Z" }),
        { id: "q", kind: "question", by: "agent", at: "2026-12-15T10:02:00Z", answer: null },
        { id: "q2", kind: "question", by: "agent", at: "2026-12-15T10:02:00Z", answer: "yes" },
        { id: "t1", kind: "test", by: "agent", at: "2026-12-15T10:03:00Z" },
        {
          id: "r1",
          kind: "result",
          by: "Rigo",
          testId: "t1",
          outcome: "pass",
          at: "2026-12-15T10:04:00Z",
        },
        { id: "t2", kind: "test", by: "agent", at: "2026-12-15T10:03:00Z" },
        { id: "m", kind: "review", by: "agent", at: "2026-12-15T10:03:00Z" },
        // With the dev thread (routed, not escalated): not Rigo's, so not kept; escalated: kept.
        { id: "q3", kind: "question", by: "agent", at: "2026-12-15T10:02:00Z", routed: true },
        {
          id: "q4",
          kind: "question",
          by: "agent",
          at: "2026-12-15T10:02:00Z",
          routed: true,
          escalatedAt: "x",
        },
        comment("new", { at: "2026-12-15T10:09:00Z" }),
      ],
    };
    const lean = leanItem(item);
    // Exactly what the web shows as open (leanRules.mjs): a waiting review is history there.
    expect(lean.comments.map((c) => c.id)).toEqual(["q", "t2", "q4"]);
    expect(lean.hiddenComments).toBe(7);
    expect(lean.hiddenReplies).toBe(1);
    expect(item.comments).toHaveLength(10);
  });

  it("leaves open items, and finished ones the page has open, whole", () => {
    const body = {
      version: 3,
      items: [
        { id: "a", status: "done", comments: [comment("1")] },
        { id: "b", status: "done", comments: [comment("1")] },
        { id: "c", status: "agent", comments: [comment("1")] },
      ],
    };
    const view = leanView(body, new Set(["b"]));
    expect(view.items.map((i) => i.comments.length)).toEqual([0, 1, 1]);
    expect(view.items[0].hiddenComments).toBe(1);
    expect(view.items[1]).toBe(body.items[1]);
  });
});

describe("fullIds", () => {
  it("keeps as many items whole as the page may ask for", () => {
    const ids = Array.from({ length: WHOLE_ITEMS_MAX + 5 }, (_, i) => `id${i}`).join(",");
    expect(fullIds(ids).size).toBe(WHOLE_ITEMS_MAX);
  });
});

describe("deltaOf", () => {
  it("carries only changed parts and items, the order, and parts gone", () => {
    const before = {
      version: 1,
      batches: [1],
      movedFrom: "x",
      items: [
        { id: "a", t: 1 },
        { id: "b", t: 1 },
      ],
    };
    const after = {
      version: 2,
      batches: [1],
      items: [
        { id: "c", t: 1 },
        { id: "a", t: 2 },
      ],
    };
    const delta = deltaOf(after, viewHashes(after), viewHashes(before), '"1.x"');
    expect(delta).toEqual({
      delta: true,
      since: '"1.x"',
      version: 2,
      dropped: ["movedFrom"],
      items: [
        { id: "c", t: 1 },
        { id: "a", t: 2 },
      ],
      itemIds: ["c", "a"],
    });
  });
});

describe("list parts", () => {
  it("sends a log with one new entry as that entry and a run of the old ones", () => {
    const log = (n) => Array.from({ length: n }, (_, i) => ({ at: i, what: "x".repeat(100) }));
    const before = { activity: log(50) };
    const after = { activity: [{ at: 99, what: "new" }, ...log(49)] };
    const delta = deltaOf(after, viewHashes(after), viewHashes(before), '"1"');
    expect(delta.activity).toBeUndefined();
    expect(delta.patches).toEqual({ activity: [{ v: { at: 99, what: "new" } }, [0, 49]] });
    expect(JSON.stringify(delta).length).toBeLessThan(200);
  });

  it("sends a list whole when little of it is kept", () => {
    const now = [{ a: 1 }, { a: 2 }, { a: 3 }];
    const hashes = (list) => viewHashes({ l: list }).lists.get("l");
    expect(listPatch(now, hashes(now), hashes([{ a: 9 }, { a: 3 }]))).toBeNull();
    expect(listPatch(now, hashes(now), hashes([{ a: 1 }, { a: 2 }]))).toEqual([
      [0, 2],
      { v: { a: 3 } },
    ]);
  });
});

describe("pageRead", () => {
  const etagOf = (payload) => `"9.${Buffer.from(payload).toString("base64url")}"`;
  const params = (query) => new URLSearchParams(query);
  const body = (t) => ({
    version: t,
    items: [
      { id: "a", status: "done", comments: [comment("1"), comment("2")] },
      { id: "b", status: "agent", t },
    ],
  });

  it("answers whole, then 304 for the same, then only the changes", () => {
    const memory = createReadMemory();
    const first = pageRead({
      body: body(1),
      chat: "c",
      params: params("lean=1"),
      ifNoneMatch: null,
      memory,
      etagOf,
    });
    const whole = JSON.parse(first.payload);
    expect(whole.delta).toBeUndefined();
    expect(whole.items[0].comments).toEqual([]);
    expect(
      pageRead({
        body: body(1),
        chat: "c",
        params: params("lean=1"),
        ifNoneMatch: first.etag,
        memory,
        etagOf,
      }).status,
    ).toBe(304);
    const next = pageRead({
      body: body(2),
      chat: "c",
      params: params(`lean=1&since=${first.etag}`),
      ifNoneMatch: first.etag,
      memory,
      etagOf,
    });
    // Same order: no itemIds.
    expect(JSON.parse(next.payload)).toEqual({
      delta: true,
      since: first.etag,
      version: 2,
      items: [{ id: "b", status: "agent", t: 2 }],
    });
  });

  it("answers whole when it doesn't remember the read, or it was another chat's", () => {
    const memory = createReadMemory();
    const first = pageRead({
      body: body(1),
      chat: "c",
      params: params("lean=1"),
      ifNoneMatch: null,
      memory,
      etagOf,
    });
    for (const [chat, since] of [
      ["c", '"0.unknown"'],
      ["other", first.etag],
    ]) {
      const answer = pageRead({
        body: body(2),
        chat,
        params: params(`lean=1&since=${since}`),
        ifNoneMatch: null,
        memory,
        etagOf,
      });
      expect(JSON.parse(answer.payload).delta).toBeUndefined();
    }
  });

  it("forgets the oldest reads past its limits", () => {
    const memory = createReadMemory({ perChat: 2, chats: 2 });
    memory.put("c", "1", viewHashes({}));
    memory.put("c", "2", viewHashes({}));
    memory.put("c", "3", viewHashes({}));
    expect(memory.get("c", "1")).toBeNull();
    memory.put("d", "1", viewHashes({}));
    memory.put("e", "1", viewHashes({}));
    expect(memory.get("c", "3")).toBeNull();
    expect(memory.get("e", "1")).not.toBeNull();
  });
});

// On a running hub.
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const PAGE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
const hubs = [];

async function startHub() {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-179-"));
  const hub = { data, output: "" };
  hubs.push(hub);
  const port = await freePort();
  hub.child = NodeChildProcess.spawn(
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
        HUB_CHAT_TOKENS: "off",
        HUB_DATABASE_URL: "",
        HUB_STORE: "sqlite",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  hub.url = `http://127.0.0.1:${port}`;
  await new Promise((resolve, reject) => {
    const take = (chunk) => {
      hub.output += chunk;
      if (hub.output.includes("hub listening")) resolve();
    };
    hub.child.stdout.on("data", take);
    hub.child.stderr.on("data", take);
    hub.child.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${hub.output}`)));
  });
  hub.call = async (path, { method = "GET", headers = {}, body } = {}) => {
    const response = await fetch(`${hub.url}${path}`, {
      method,
      headers: { "content-type": "application/json", ...LOGIN, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      text,
      body: text ? JSON.parse(text) : null,
      headers: response.headers,
    };
  };
  return hub;
}

afterAll(() => {
  for (const hub of hubs) {
    hub.child?.kill();
    NodeFS.rmSync(hub.data, { recursive: true, force: true });
  }
});

describe("GET /fleet/workitems on a running hub", () => {
  it("old callers get the whole list; the page gets it lean, then only what changed", async () => {
    const hub = await startHub();
    const path = `/fleet/workitems/${encodeURIComponent("thread:chat-0179")}`;
    const post = (body) =>
      hub.call(path, { method: "POST", headers: PAGE, body: { by: "Rigo", ...body } });
    const made = [];
    for (const title of ["Finished one", "Open one"]) {
      const created = await post({ op: "create", type: "feature", title });
      expect(created.status, created.text).toBe(200);
      made.push(created.body.item.id);
    }
    for (let n = 0; n < 5; n += 1)
      expect(
        (await post({ op: "comment", item: made[0], kind: "note", text: `history ${n}` })).status,
      ).toBe(200);
    const done = await post({ op: "status", item: made[0], status: "done" });
    expect(done.status, done.text).toBe(200);

    const old = await hub.call(path);
    const oldDone = old.body.items.find((i) => i.id === made[0]);
    expect(oldDone.comments.length).toBeGreaterThanOrEqual(5);
    expect(oldDone.hiddenComments).toBeUndefined();
    expect(old.body.delta).toBeUndefined();

    const lean = await hub.call(`${path}?lean=1`);
    const leanDone = lean.body.items.find((i) => i.id === made[0]);
    expect(leanDone.comments).toEqual([]);
    expect(leanDone.hiddenComments).toBe(oldDone.comments.length);
    expect(lean.text.length).toBeLessThan(old.text.length);
    const etag = lean.headers.get("etag");
    expect(etag).toMatch(/^"\d+\.[\w-]+"$/);
    expect(
      (
        await hub.call(`${path}?lean=1&since=${encodeURIComponent(etag)}`, {
          headers: { "if-none-match": etag },
        })
      ).status,
    ).toBe(304);

    // The page opens the finished item: it comes whole.
    const opened = await hub.call(
      `${path}?lean=1&full=${made[0]}&since=${encodeURIComponent(etag)}`,
    );
    expect(opened.body.delta).toBe(true);
    expect(opened.body.itemIds).toBeUndefined();
    expect(opened.body.items.map((i) => i.id)).toEqual([made[0]]);
    expect(opened.body.items[0].comments).toHaveLength(oldDone.comments.length);

    // A save on the open item: the re-read carries that item and the parts that moved, not the list.
    expect(
      (await post({ op: "comment", item: made[1], kind: "note", text: "a new note" })).status,
    ).toBe(200);
    const after = await hub.call(`${path}?lean=1&since=${encodeURIComponent(etag)}`);
    expect(after.body.delta).toBe(true);
    expect(after.body.items.map((i) => i.id)).toEqual([made[1]]);
    expect(after.body.itemIds).toBeUndefined();
    expect(after.body.items[0].comments.at(-1).text).toBe("a new note");
    expect(after.text.length).toBeLessThan(lean.text.length);
  });
});
