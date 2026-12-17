// #99: one of each on the running hub: one Needs you (GET /fleet/needs), one snooze write
// (POST /fleet/snooze) and the retired hub pages forwarding to T3's screens.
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
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
// What a browser on the hub's own page sends with fetch (an agent's curl or desk.mjs doesn't).
const PAGE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };

async function hubCall(path, { method = "GET", headers = {}, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    redirect: "manual",
    headers: { "content-type": "application/json", ...LOGIN, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const json = response.headers.get("content-type")?.includes("json");
  return {
    status: response.status,
    location: response.headers.get("location"),
    body: json && text ? JSON.parse(text) : null,
  };
}
const items = (chat, body, headers) =>
  hubCall(`/fleet/workitems/${chat}`, { method: "POST", headers, body });
const fromChat = (chat) => ({ "x-t3-thread": chat });

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-99-"));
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
        HUB_FLAG_2e53cbbe7eea: "on",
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

describe("#99: one of each, on the running hub", () => {
  it("forwards the retired hub pages to T3's screens", async () => {
    expect(await hubCall("/fleet/repos")).toMatchObject({ status: 302, location: "/hub/overview" });
    expect(await hubCall("/fleet/machines")).toMatchObject({
      status: 302,
      location: "/hub/machines",
    });
    expect(await hubCall("/fleet/project?app=Precon")).toMatchObject({
      status: 302,
      location: "/hub/overview?open=repo%3APrecon",
    });
    const nav = (await hubCall("/fleet/nav")).body.items.map((item) => item.id);
    expect(nav).toContain("machines");
    expect(nav).not.toContain("repos");
  });

  it("serves one Needs you and takes every snooze through one write, Rigo's alone", async () => {
    await items(DEV, { op: "create", title: "Header", by: "agent" }, fromChat(DEV));
    await items(
      DEV,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "approval",
        text: "Ship it?",
        options: ["Approve: ship it", "Decline: hold it"],
        rec: "Approve",
        changes: "Whether it ships",
        by: "agent",
      },
      fromChat(DEV),
    );
    const needs = (await hubCall("/fleet/needs")).body;
    for (const key of ["needs", "asks", "hotfixes", "toTest", "held", "rowSnoozes", "reminders"])
      expect(needs).toHaveProperty(key);
    const need = needs.needs.find((entry) => entry.threadId === DEV);
    expect(need.text).toBe("Ship it?");

    const until = "2099-01-01T00:00:00.000Z";
    // A chat can't snooze, through the new write or the old one.
    expect(
      (await items(DEV, { op: "snooze", item: need.item.id, until }, fromChat(DEV))).status,
    ).toBe(403);
    const snooze = (body, headers = PAGE) =>
      hubCall("/fleet/snooze", { method: "POST", headers, body });
    expect((await snooze({ until, need }, { ...PAGE, ...fromChat(DEV) })).status).toBe(403);
    expect((await snooze({ until, need })).status).toBe(200);
    const after = (await hubCall("/fleet/needs")).body;
    expect(after.needs.find((entry) => entry.threadId === DEV)).toBeUndefined();

    const row = { key: "need:deploy-1", rowAt: "x", title: "Deploy", detail: "failed" };
    expect((await snooze({ until, row })).body.snoozes).toMatchObject([{ key: "need:deploy-1" }]);
    expect((await hubCall("/fleet/needs")).body.rowSnoozes).toMatchObject([
      { key: "need:deploy-1" },
    ]);
    expect((await snooze({ until: null, row })).body.snoozes).toEqual([]);
  });

  it("#127: keeps each person's pinned chats, written by the person and never by a chat", async () => {
    const pins = (body, headers = PAGE) =>
      hubCall("/fleet/pins", { method: "POST", headers, body });
    const ref = { environmentId: "env-1", threadId: DEV };
    expect((await pins({ action: "pin", ref }, { ...PAGE, ...fromChat(DEV) })).status).toBe(403);
    expect((await pins({ action: "pin", ref })).body.pins).toMatchObject([ref]);
    expect((await hubCall("/fleet/pins")).body.pins).toMatchObject([ref]);
    expect((await pins({ action: "unpin", ref })).body.pins).toEqual([]);
  });

  it("#195: lists the repos in the order Rigo's page saved, which no chat can change", async () => {
    for (const app of ["Alpha", "Beta", "Gamma"])
      await hubCall(`/fleet/projects/${app}`, {
        method: "POST",
        headers: PAGE,
        body: { vision: app },
      });
    const order = (apps, headers = PAGE) =>
      hubCall("/fleet/repo-order", { method: "POST", headers, body: { apps } });
    const listed = async () => {
      const home = (await hubCall("/fleet/home")).body;
      const { projects } = (await hubCall("/fleet/projects")).body;
      const ours = (rows) =>
        rows.map((row) => row.app).filter((app) => ["Alpha", "Beta", "Gamma"].includes(app));
      expect(ours(projects)).toEqual(ours(home.repos));
      return { apps: ours(home.repos), ordered: home.ordered };
    };
    expect(await listed()).toEqual({ apps: ["Alpha", "Beta", "Gamma"], ordered: false });
    // A chat, with or without the hub page's headers, and a plain request are all refused.
    for (const headers of [fromChat(DEV), { ...PAGE, ...fromChat(DEV) }, {}])
      expect((await order(["Gamma"], headers)).status).toBe(403);
    expect((await listed()).ordered).toBe(false);
    expect((await order(["Gamma", "Alpha"])).status).toBe(200);
    expect(await listed()).toEqual({ apps: ["Gamma", "Alpha", "Beta"], ordered: true });
    expect((await order([])).status).toBe(200);
    expect(await listed()).toEqual({ apps: ["Alpha", "Beta", "Gamma"], ordered: false });
  });

  it("keeps the old phone-now read and the old snooze writes working for older builds", async () => {
    await items(DEV, { op: "create", title: "Footer", by: "agent" }, fromChat(DEV));
    await items(
      DEV,
      {
        op: "block",
        type: "blocking",
        item: 2,
        kind: "approval",
        text: "Merge it?",
        options: ["Approve: merge it", "Decline: hold it"],
        rec: "Approve",
        changes: "Whether it merges",
        by: "agent",
      },
      fromChat(DEV),
    );
    const old = await hubCall("/fleet/phone-now");
    expect(old.status).toBe(200);
    const need = old.body.needs.find((entry) => entry.text === "Merge it?");
    expect(need).toBeDefined();

    const until = "2099-01-01T00:00:00.000Z";
    expect((await items(DEV, { op: "snooze", item: need.item.id, until }, PAGE)).status).toBe(200);
    const needs = (await hubCall("/fleet/needs")).body.needs;
    expect(needs.find((entry) => entry.text === "Merge it?")).toBeUndefined();

    const row = { key: "need:deploy-2", rowAt: "x", title: "Deploy", detail: "failed", until };
    const post = (headers) => hubCall("/fleet/phone-now", { method: "POST", headers, body: row });
    expect((await post({ ...PAGE, ...fromChat(DEV) })).status).toBe(403);
    expect((await post(PAGE)).status).toBe(200);
    expect((await hubCall("/fleet/needs")).body.rowSnoozes).toMatchObject([
      { key: "need:deploy-2" },
    ]);
  });
});
