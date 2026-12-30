// A running hub, the real desk tool and chat tokens on: preview, move, the old chat afterwards, undo.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { chatToken } from "./chatTokens.mjs";

const listen = (server) =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
const freePort = async () => {
  const probe = NodeNet.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
};

const APP = "TestApp";
const OLD = "thread:old-chat-0189";
const NEW = "thread:new-chat-0189";
const HELPER = "thread:helper-0189";
const STRAY = "thread:stray-chat-0189";
const FOREIGN = "thread:foreign-chat-0189";
const MACHINES = {
  envy: { env: "env-envy", key: "fake-key-envy-00000000000000000000000000000000" },
  zbook: { env: "env-zbook", key: "fake-key-zbook-0000000000000000000000000000000" },
};
const KEY_OF = { [NEW]: MACHINES.zbook.key, [FOREIGN]: MACHINES.zbook.key };
const keyOf = (chat) => KEY_OF[chat] ?? MACHINES.envy.key;
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const PAGE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
const as = (chat) => ({ "x-t3-thread": chat, "x-t3-chat-token": chatToken(keyOf(chat), chat) });

let hub;
let data;
let port;
let serve;
let servePort;
let cookie;
let output = "";

const call = async (path, { headers = {}, body } = {}) => {
  const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...LOGIN, ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: answer.status, body: await answer.json(), headers: answer.headers };
};
/** The real desk tool as T3 runs it in `chat`, against this hub only. */
const desk = (chat, ...args) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      process.execPath,
      [new URL("../skills/dev-desk/desk.mjs", import.meta.url).pathname, ...args],
      {
        env: {
          ...process.env,
          T3_FLEET_HUB_URL: `http://127.0.0.1:${servePort}`,
          T3CODE_THREAD_ID: chat,
          T3CODE_HUB_TOKEN: chatToken(keyOf(chat), chat),
        },
      },
      (_error, stdout, stderr) => resolve(stdout + stderr),
    );
  });
const report = (name, threads, projects) =>
  call("/fleet/chats", {
    headers: { authorization: `Bearer ${MACHINES[name].key}` },
    body: { environmentId: MACHINES[name].env, machine: name, projects, threads },
  });
const idle = (id, projectId, more = {}) => ({
  id,
  title: id,
  projectId,
  status: "idle",
  archivedAt: null,
  ...more,
});
const items = async (chat) => (await call(`/fleet/workitems/${chat}`)).body;
const move = (chat, body) => call("/fleet/items-move", { headers: as(chat), body });
const backups = () =>
  NodeFS.existsSync(NodePath.join(data, "backups"))
    ? NodeFS.readdirSync(NodePath.join(data, "backups")).filter((n) => n.startsWith("items-move-"))
    : [];

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-189-"));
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
        HUB_CHAT_TOKENS: "on",
        HUB_FLAG_25243564ff5e: "on",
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
  // Stands in for Tailscale Serve: adds the login the desk tool never sends.
  serve = NodeHttp.createServer((req, res) => {
    const out = NodeHttp.request(
      {
        host: "127.0.0.1",
        port,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, ...LOGIN },
      },
      (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      },
    );
    out.on("error", () => res.destroy());
    req.pipe(out);
  });
  servePort = await listen(serve);
  await fetch(`http://127.0.0.1:${port}/fleet/catalog`, {
    method: "PUT",
    headers: { "content-type": "application/json", ...LOGIN },
    body: JSON.stringify({
      baseVersion: 0,
      document: JSON.stringify({
        schemaVersion: 1,
        targets: Object.values(MACHINES).map(({ env }) => ({
          _tag: "BearerConnectionTarget",
          environmentId: env,
        })),
        profiles: [],
        credentials: [],
        remoteDpopTokens: [],
        disabledEnvironmentIds: [],
      }),
    }),
  });
  const line = output.split("\n").find((entry) => entry.includes('"setupCode"'));
  const signed = await call("/fleet/signin/password", {
    headers: PAGE,
    body: { password: "made-up test password 189", setupCode: JSON.parse(line).setupCode },
  });
  cookie = (signed.headers.get("set-cookie") ?? "").split(";")[0];
  await report(
    "envy",
    [
      idle(OLD, "p1"),
      idle(STRAY, "p1"),
      idle(HELPER, "p1", {
        lineage: { parentThreadId: OLD, relationshipToParent: "subagent" },
        delegatedFrom: { threadId: OLD },
      }),
    ],
    [{ id: "p1", title: APP }],
  );
  await report(
    "zbook",
    [idle(NEW, "p2"), idle(FOREIGN, "p3")],
    [
      { id: "p2", title: APP },
      { id: "p3", title: "OtherApp" },
    ],
  );
  await call(`/fleet/records/${APP}/frontend`, {
    headers: as(OLD),
    body: { repo: "o/TestApp", machine: "envy", chat: { threadId: OLD } },
  });
  // Rigo adds them: a Front-end agent's create is only a proposal awaiting his Allow.
  for (const title of ["First", "Second"])
    await call(`/fleet/workitems/${OLD}`, {
      headers: { ...PAGE, cookie },
      body: { op: "create", title },
    });
  await desk(OLD, "items", "note", "1", "Started");
});

afterAll(() => {
  serve?.close();
  hub?.kill();
  NodeFS.rmSync(data, { recursive: true, force: true });
});

describe("moving a repo's Work Items on the running hub", () => {
  it("previews in counts and changes nothing", async () => {
    const before = await items(OLD);
    const text = await desk(OLD, "items", "move", NEW);
    expect(text).toContain("Would move TestApp's Work Items");
    expect(text).toContain("2 Work Items (2 open)");
    expect(text).toContain("the next item is still #3");
    expect(text).toContain("Nothing changed yet");
    expect((await items(OLD)).items).toEqual(before.items);
    expect((await items(NEW)).items).toEqual([]);
    expect(backups()).toEqual([]);
  });

  it("is refused to every other chat, an unsigned page, a forged token and a wrong target", async () => {
    const body = { action: "move", from: OLD, to: NEW };
    for (const chat of [NEW, STRAY, HELPER]) expect((await move(chat, body)).status).toBe(403);
    expect((await call("/fleet/items-move", { body })).status).toBe(403);
    expect((await call("/fleet/items-move", { headers: PAGE, body })).status).toBe(403);
    const forged = { "x-t3-thread": OLD, "x-t3-chat-token": chatToken(MACHINES.zbook.key, OLD) };
    expect((await call("/fleet/items-move", { headers: forged, body })).status).toBe(403);
    const foreign = await move(OLD, { ...body, to: FOREIGN });
    expect(foreign.status).toBe(409);
    expect(foreign.body.error).toMatch(/OtherApp/);
    expect((await move(OLD, { ...body, to: HELPER })).body.error).toMatch(/helper/);
    expect((await move(OLD, { ...body, to: "thread:nowhere-1" })).body.error).toMatch(/No machine/);
    // The unchecked way round is shut too, for the items' own chat and for clearing the record.
    for (const chat of [{ threadId: STRAY }, null]) {
      const direct = await call(`/fleet/records/${APP}/frontend`, {
        headers: as(STRAY),
        body: { chat },
      });
      expect(direct.status).toBe(409);
    }
    expect((await items(OLD)).items).toHaveLength(2);
  });

  it("moves once, with a backup only the hub's user can read", async () => {
    const before = await items(OLD);
    const text = await desk(OLD, "items", "move", NEW, "--yes");
    expect(text).toContain("Moved TestApp's Work Items");
    const after = await items(NEW);
    expect(after.items.map((item) => [item.number, item.title, item.comments])).toEqual(
      before.items.map((item) => [item.number, item.title, item.comments]),
    );
    expect(backups()).toHaveLength(1);
    expect(NodeFS.statSync(NodePath.join(data, "backups", backups()[0])).mode & 0o777).toBe(0o600);
    const { record } = (await call(`/fleet/records/${APP}/frontend`)).body;
    expect(record).toMatchObject({ machine: "zbook", chat: { threadId: NEW } });
    expect(await desk(OLD, "items", "move", NEW, "--yes")).toContain("Already moved");
    expect(backups()).toHaveLength(1);
  });

  it("shows the new chat's items to the old chat with one notice, and takes no change from it", async () => {
    const shown = await desk(OLD, "items", "show");
    expect(shown.match(/moved to the TestApp chat/g)).toHaveLength(1);
    expect(shown).toContain("First");
    expect((await items(OLD)).notice).toContain(NEW);
    expect((await items(NEW)).notice).toBeUndefined();
    for (const chat of [OLD, NEW]) {
      const write = await call(`/fleet/workitems/${chat}`, {
        headers: as(OLD),
        body: { op: "create", title: "Late" },
      });
      expect(write.status).toBe(403);
      expect(write.body.error).toMatch(/can read them but not change them/);
    }
    expect(await desk(OLD, "role", "frontend", "--app", APP)).toMatch(/moved to chat/);
    expect((await call(`/fleet/asks/${encodeURIComponent(OLD)}`)).body).toMatchObject({
      threadId: NEW,
      asks: [],
    });
  });

  it("doesn't count the old chat's look as the new chat reading", async () => {
    const before = (await items(NEW)).agentSeen;
    await call(`/fleet/workitems/${OLD}?reader=agent`, { headers: as(OLD) });
    await call(`/fleet/workitems/${NEW}?reader=agent`, { headers: as(OLD) });
    expect((await items(NEW)).agentSeen).toBe(before);
  });

  it("drops a change that was still arriving when the items moved", async () => {
    // The hub picks the chat when the request starts; the rest of it arrives after the undo.
    let finish;
    const late = new Promise((resolve, reject) => {
      const req = NodeHttp.request(
        {
          host: "127.0.0.1",
          port,
          path: `/fleet/workitems/${NEW}`,
          method: "POST",
          headers: { "content-type": "application/json", ...LOGIN, ...as(NEW) },
        },
        (answer) => {
          let text = "";
          answer.on("data", (chunk) => (text += chunk));
          answer.on("end", () => resolve({ status: answer.statusCode, text }));
        },
      );
      req.on("error", reject);
      req.write('{"op":"create",');
      finish = () => req.end('"title":"Too late"}');
    });
    // A read answered after the first half was sent means the hub has started on it.
    await items(NEW);
    expect(await desk(NEW, "items", "move", "--undo")).toContain("Undone");
    finish();
    expect(await late).toMatchObject({ status: 400, text: expect.stringContaining("just moved") });
    expect((await items(NEW)).items).toEqual([]);
    expect((await items(OLD)).items).toHaveLength(2);
    expect(await desk(OLD, "items", "move", NEW, "--yes")).toContain("Moved TestApp");
  });

  it("delivers the hub's messages to the new chat's machine, none to the old one's", async () => {
    const jobs = async (name) =>
      (await call(`/fleet/wake?environmentId=${MACHINES[name].env}`)).body.jobs;
    expect((await jobs("zbook")).map((job) => job.threadId)).toContain(NEW);
    expect(await jobs("envy")).toEqual([]);
  });

  it("undoes the move from the new chat only, then moves again", async () => {
    expect(await desk(OLD, "items", "move", "--undo")).toMatch(/only Rigo or the chat/);
    expect(await desk(NEW, "items", "move", "--undo")).toContain("Undone");
    expect((await items(OLD)).items.map((item) => item.number)).toEqual([1, 2]);
    expect((await items(OLD)).notice).toBeUndefined();
    expect((await items(NEW)).items).toEqual([]);
    expect(await desk(NEW, "items", "move", "--undo")).toContain("Nothing to undo");
    expect(await desk(OLD, "items", "move", NEW, "--yes")).toContain("Moved TestApp");
  });

  it("a helper that still names the old chat reaches the new one, and then undo is refused", async () => {
    const text = await desk(HELPER, "items", "progress", "1", "building", "Halfway", "--chat", OLD);
    expect(text).toContain("moved to the TestApp chat");
    const after = await items(NEW);
    expect(after.items.find((item) => item.number === 1).progress.stage).toBe("building");
    expect(await desk(NEW, "items", "move", "--undo")).toMatch(/Something new was written/);
    expect((await items(NEW)).items).toHaveLength(2);
  });

  it("lets Rigo's signed-in page work through the old link and move the items back", async () => {
    const rigo = { ...PAGE, cookie };
    const added = await call(`/fleet/workitems/${OLD}`, {
      headers: rigo,
      body: { op: "create", title: "From Rigo" },
    });
    expect(added.status).toBe(200);
    expect((await items(NEW)).items.map((item) => item.number)).toEqual([1, 2, 3]);
    const back = await call("/fleet/items-move", {
      headers: rigo,
      body: { action: "move", from: NEW, to: OLD },
    });
    expect(back.body).toMatchObject({ from: NEW, to: OLD, counts: { items: 3 } });
    expect((await items(OLD)).items).toHaveLength(3);
    expect(output).not.toContain(MACHINES.envy.key);
  });

  it("moves nothing when the backup can't be written", async () => {
    const dir = NodePath.join(data, "backups");
    NodeFS.rmSync(dir, { recursive: true, force: true });
    NodeFS.writeFileSync(dir, "in the way");
    const failed = await move(OLD, { action: "move", from: OLD, to: NEW });
    expect(failed.status).toBe(500);
    expect(failed.body.error).toMatch(/Nothing was moved/);
    expect((await items(OLD)).items).toHaveLength(3);
    const { record } = (await call(`/fleet/records/${APP}/frontend`)).body;
    expect(record.chat.threadId).toBe(OLD);
  });
});
