// On the running hub: per-machine keys and per-chat tokens on (HUB_CHAT_TOKENS=on) and
// off (HUB_CHAT_TOKENS=off, the kill switch). Fake keys only.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { chatToken } from "./chatTokens.mjs";

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const ENV_A = "env-machine-a";
const ENV_B = "env-machine-b";
const KEY_A = "fake-key-machine-a-000000000000000000000000000";
const KEY_A2 = "fake-key-machine-a-reinstalled-0000000000000000";
const KEY_B = "fake-key-machine-b-000000000000000000000000000";
const KEY_X = "fake-key-swapped-in-later-0000000000000000000000";
const DEV = "thread:dev-thread-0088";
const OTHER = "thread:other-thread-0089";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const PAGE = { "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors" };
const asChat = (chat, token) => ({
  "x-t3-thread": chat,
  ...(token === undefined ? {} : { "x-t3-chat-token": token }),
});

async function startHub(chatTokens, { seed, env = {} } = {}) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-88-"));
  seed?.(data);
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
        HUB_GITHUB_TOKEN: "",
        HUB_WHO_MAY: "on",
        HUB_CHAT_TOKENS: chatTokens,
        ...env,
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
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.once("exit", (code) => reject(new Error(`hub exited (${code}):\n${output}`)));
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
    return { status: response.status, body: parsed, text, headers: response.headers };
  };
  let cookie = null;
  // saveKeys writes machine-keys.json.<pid>.tmp first; a directory there makes every save fail.
  const blocker = NodePath.join(data, `machine-keys.json.${child.pid}.tmp`);
  return {
    call,
    data,
    breakKeyWrites: () => NodeFS.mkdirSync(blocker),
    fixKeyWrites: () => NodeFS.rmSync(blocker, { recursive: true, force: true }),
    /** Puts these machines in the hub's catalog (made-up targets, no logins). */
    catalog: async (environmentIds) => {
      const current = await call("/fleet/catalog");
      return call("/fleet/catalog", {
        method: "PUT",
        body: {
          baseVersion: current.body?.version ?? 0,
          document: JSON.stringify({
            schemaVersion: 1,
            targets: environmentIds.map((environmentId) => ({
              _tag: "BearerConnectionTarget",
              environmentId,
            })),
            profiles: [],
            credentials: [],
            remoteDpopTokens: [],
            disabledEnvironmentIds: [],
          }),
        },
      });
    },
    /** Sets a made-up hub password with the setup code from the log; keeps the session cookie. */
    signIn: async () => {
      const line = output.split("\n").find((entry) => entry.includes('"setupCode"'));
      const answer = await call("/fleet/signin/password", {
        method: "POST",
        headers: PAGE,
        body: { password: "made-up test password 88", setupCode: JSON.parse(line).setupCode },
      });
      cookie = (answer.headers.get("set-cookie") ?? "").split(";")[0];
      return answer.status;
    },
    rigo: () => ({ ...PAGE, cookie }),
    report: (environmentId, key, threads) =>
      call("/fleet/chats", {
        method: "POST",
        headers: key ? { authorization: `Bearer ${key}` } : {},
        body: {
          environmentId,
          machine: environmentId,
          projects: [],
          threads: threads.map((id) => ({ id, title: id, status: "idle", archivedAt: null })),
        },
      }),
    create: (chat, headers) =>
      call(`/fleet/workitems/${chat}`, {
        method: "POST",
        headers,
        body: { op: "create", title: "A change", by: "agent" },
      }),
    output: () => output,
    stop: () => {
      child.kill();
      NodeFS.rmSync(data, { recursive: true, force: true });
    },
  };
}

describe("#88 on the running hub, flag on", () => {
  let hub;
  beforeAll(async () => {
    hub = await startHub("on");
    expect((await hub.catalog([ENV_A, ENV_B])).status).toBe(200);
    expect(await hub.signIn()).toBe(200);
  });
  afterAll(() => hub?.stop());

  it("enrolls a machine's first key and pins its chats; never shows the key", async () => {
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(200);
    const keys = await hub.call("/fleet/machine-keys");
    expect(keys.body).toMatchObject({ enforced: true, policy: "first", waiting: [] });
    expect(keys.body.machines).toEqual([
      expect.objectContaining({ environmentId: ENV_A, chats: 1 }),
    ]);
    expect(keys.text).not.toContain(KEY_A);
    expect(hub.output()).not.toContain(KEY_A);
  });

  it("takes a chat's write with its own token", async () => {
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(200);
  });

  it("refuses a write whose token is for another chat", async () => {
    const refused = await hub.create(DEV, asChat(DEV, chatToken(KEY_A, OTHER)));
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/doesn't match/);
  });

  it("refuses a chat's write with no token", async () => {
    const refused = await hub.create(DEV, asChat(DEV));
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/no chat token/);
  });

  it("refuses a chat no keyed machine has reported", async () => {
    const refused = await hub.create(OTHER, asChat(OTHER, chatToken(KEY_A, OTHER)));
    expect(refused.status).toBe(403);
  });

  it("still takes Rigo's own signed-in page with no token", async () => {
    expect((await hub.create(DEV, hub.rigo())).status).toBe(200);
  });

  it("refuses page headers without Rigo's session once he has a password", async () => {
    expect((await hub.create(DEV, PAGE)).status).toBe(403);
    const allow = await hub.call(`/fleet/machine-keys/${ENV_A}`, {
      method: "POST",
      headers: PAGE,
      body: { outcome: "allow" },
    });
    expect(allow.status).toBe(403);
  });

  it("keeps a chat on its first machine when a second machine reports it", async () => {
    expect((await hub.report(ENV_B, KEY_B, [DEV])).status).toBe(200);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_B, DEV)))).status).toBe(403);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(200);
  });

  it("refuses a changed key until Rigo allows it on Needs you", async () => {
    const changed = await hub.report(ENV_A, KEY_A2, [DEV]);
    expect(changed.status).toBe(403);
    const needs = (await hub.call("/fleet/needs")).body.needs;
    const waiting = needs.filter((need) => need.machineKey === ENV_A);
    expect(waiting).toHaveLength(1);
    expect(JSON.stringify(needs)).not.toContain(KEY_A2);

    // A second, different key can't take the waiting one's place before Rigo decides.
    expect((await hub.report(ENV_A, KEY_X, [DEV])).status).toBe(403);
    expect((await hub.call("/fleet/machine-keys")).body.waiting).toHaveLength(1);
    expect(hub.output()).toContain("dropped a second new key");

    // A chat can't allow a key; only Rigo's page can.
    const byChat = await hub.call(`/fleet/machine-keys/${ENV_A}`, {
      method: "POST",
      headers: asChat(DEV, chatToken(KEY_A, DEV)),
      body: { outcome: "allow" },
    });
    expect(byChat.status).toBe(403);

    const allowed = await hub.call(`/fleet/machine-keys/${ENV_A}`, {
      method: "POST",
      headers: hub.rigo(),
      body: { outcome: "allow" },
    });
    expect(allowed.status).toBe(200);
    // The key Rigo allowed is the first one that waited, not the swapped-in one.
    expect((await hub.report(ENV_A, KEY_X, [DEV])).status).toBe(403);
    expect((await hub.report(ENV_A, KEY_A2, [DEV])).status).toBe(200);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A2, DEV)))).status).toBe(200);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(403);
    const after = (await hub.call("/fleet/needs")).body.needs;
    expect(after.some((need) => need.machineKey === ENV_A)).toBe(false);
  });

  it("drops a declined key and keeps refusing it", async () => {
    expect((await hub.report(ENV_B, KEY_A, [])).status).toBe(403);
    const declined = await hub.call(`/fleet/machine-keys/${ENV_B}`, {
      method: "POST",
      headers: hub.rigo(),
      body: { outcome: "decline" },
    });
    expect(declined.status).toBe(200);
    expect((await hub.call("/fleet/machine-keys")).body.waiting).toEqual([]);
    // The declined key stays declined: refused, and never a card again.
    expect((await hub.report(ENV_B, KEY_A, [])).status).toBe(403);
    expect((await hub.call("/fleet/machine-keys")).body.waiting).toEqual([]);
    const needs = (await hub.call("/fleet/needs")).body.needs;
    expect(needs.some((need) => need.machineKey === ENV_B)).toBe(false);
    expect((await hub.report(ENV_B, KEY_B, [])).status).toBe(200);
  });

  it("refuses a chat report with no key, and logs the machine missing its key", async () => {
    await hub.catalog([ENV_A, ENV_B, "env-no-key"]);
    expect((await hub.report("env-no-key", null, [])).status).toBe(403);
    expect(hub.output()).toMatch(/machine has no hub key[^\n]*env-no-key/);
    const keys = (await hub.call("/fleet/machine-keys")).body;
    expect(keys.missing).toEqual([{ environmentId: "env-no-key", machine: "env-no-key" }]);
  });

  it("never enrols a machine the hub doesn't know from its catalog or chat reports", async () => {
    expect((await hub.report("env-random", KEY_X, [OTHER])).status).toBe(403);
    expect((await hub.report("env-random", KEY_X, [OTHER])).status).toBe(403);
    const keys = (await hub.call("/fleet/machine-keys")).body;
    expect(keys.machines.some((entry) => entry.environmentId === "env-random")).toBe(false);
    expect(keys.waiting).toEqual([]);
    expect(hub.output()).toContain("key from a machine the hub doesn't know");
  });
});

describe("#88 flag on with no hub password", () => {
  let hub;
  beforeAll(async () => {
    hub = await startHub("on");
    await hub.catalog([ENV_A]);
  });
  afterAll(() => hub?.stop());

  it("refuses the hub page's token-free writes and says to set the password", async () => {
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(200);
    const refused = await hub.create(DEV, PAGE);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatch(/Set the hub password/);
    const notes = await hub.call("/fleet/desknotes");
    const write = await hub.call("/fleet/desknotes", {
      method: "PUT",
      headers: PAGE,
      body: {
        baseVersion: notes.body.version,
        document: JSON.stringify({ apps: {} }),
      },
    });
    expect(write.status).toBe(403);
    expect(write.body.error).toMatch(/Set the hub password/);
    // The chat itself, with its own token, still works.
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(200);
  });

  it("refuses allowing a key from page headers alone and says to set the password", async () => {
    expect((await hub.report(ENV_A, KEY_A2, [DEV])).status).toBe(403);
    const allow = await hub.call(`/fleet/machine-keys/${ENV_A}`, {
      method: "POST",
      headers: PAGE,
      body: { outcome: "allow" },
    });
    expect(allow.status).toBe(403);
    expect(allow.body.error).toMatch(/Set the hub password/);
    expect((await hub.report(ENV_A, KEY_A2, [DEV])).status).toBe(403);
  });
});

const CORRUPT = '{"machines": {"env-machine-a": {"key": "fake-key-trunc';

describe("#88 with an unreadable machine-keys.json (fails closed)", () => {
  let hub;
  beforeAll(async () => {
    hub = await startHub("on", {
      seed: (data) => NodeFS.writeFileSync(NodePath.join(data, "machine-keys.json"), CORRUPT),
    });
    await hub.catalog([ENV_A]);
    await hub.signIn();
  });
  afterAll(() => hub?.stop());

  it("logs it loudly, enrols nothing, refuses chats and leaves the file untouched", async () => {
    expect(hub.output()).toContain("ERROR: machine-keys.json is unreadable");
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(403);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(403);
    const keys = (await hub.call("/fleet/machine-keys")).body;
    expect(keys).toMatchObject({ unreadable: true, machines: [] });
    const allow = await hub.call(`/fleet/machine-keys/${ENV_A}`, {
      method: "POST",
      headers: hub.rigo(),
      body: { outcome: "allow" },
    });
    expect(allow.status).toBe(503);
    expect(NodeFS.readFileSync(NodePath.join(hub.data, "machine-keys.json"), "utf8")).toBe(CORRUPT);
  });

  it("starts enrolling again once the file reads", async () => {
    NodeFS.writeFileSync(NodePath.join(hub.data, "machine-keys.json"), "{}");
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(200);
    expect(hub.output()).toContain("machine keys readable again");
  });
});

describe("#88 on the running hub, flag off (behaviour unchanged)", () => {
  let hub;
  beforeAll(async () => {
    hub = await startHub("off");
  });
  afterAll(() => hub?.stop());

  it("takes reports with no key or a changed key", async () => {
    expect((await hub.report(ENV_A, null, [DEV])).status).toBe(200);
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(200);
    expect((await hub.report(ENV_A, KEY_A2, [DEV])).status).toBe(200);
    expect((await hub.call("/fleet/machine-keys")).body.enforced).toBe(false);
  });

  it("takes a chat's write with no token or a wrong one", async () => {
    expect((await hub.create(DEV, asChat(DEV))).status).toBe(200);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_B, DEV)))).status).toBe(200);
  });

  it("takes Rigo's page with no password, as before", async () => {
    expect((await hub.create(DEV, PAGE)).status).toBe(200);
  });

  it("puts no machine-key entry on Needs you", async () => {
    const needs = (await hub.call("/fleet/needs")).body.needs;
    expect(needs.some((need) => need.machineKey !== undefined)).toBe(false);
  });
});

describe("#88 when the key store can't be written (flag on)", () => {
  let hub;
  const keys = async () => (await hub.call("/fleet/machine-keys")).body;
  const answer = (outcome) =>
    hub.call(`/fleet/machine-keys/${ENV_A}`, {
      method: "POST",
      headers: hub.rigo(),
      body: { outcome },
    });
  beforeAll(async () => {
    hub = await startHub("on");
    await hub.catalog([ENV_A]);
    expect(await hub.signIn()).toBe(200);
  });
  afterAll(() => hub?.stop());

  it("doesn't enrol a first key it couldn't save, and answers 503", async () => {
    hub.breakKeyWrites();
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(503);
    expect((await keys()).machines).toEqual([]);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(403);
    hub.fixKeyWrites();
    expect((await hub.report(ENV_A, KEY_A, [DEV])).status).toBe(200);
    expect((await keys()).machines).toEqual([
      expect.objectContaining({ environmentId: ENV_A, chats: 1 }),
    ]);
  });

  it("doesn't pin a chat it couldn't save, and answers 503", async () => {
    hub.breakKeyWrites();
    expect((await hub.report(ENV_A, KEY_A, [DEV, OTHER])).status).toBe(503);
    expect((await keys()).machines[0].chats).toBe(1);
    expect((await hub.create(OTHER, asChat(OTHER, chatToken(KEY_A, OTHER)))).status).toBe(403);
    hub.fixKeyWrites();
  });

  it("doesn't take an Allow it couldn't save, and answers 503", async () => {
    expect((await hub.report(ENV_A, KEY_A2, [DEV])).status).toBe(403);
    hub.breakKeyWrites();
    expect((await answer("allow")).status).toBe(503);
    expect((await keys()).waiting).toHaveLength(1);
    expect((await hub.report(ENV_A, KEY_A2, [DEV])).status).toBe(403);
    expect((await hub.create(DEV, asChat(DEV, chatToken(KEY_A, DEV)))).status).toBe(200);
  });

  it("doesn't take a Decline it couldn't save, and answers 503", async () => {
    expect((await answer("decline")).status).toBe(503);
    expect((await keys()).waiting).toHaveLength(1);
    hub.fixKeyWrites();
    expect((await answer("decline")).status).toBe(200);
    expect((await keys()).waiting).toEqual([]);
  });
});

// What Rigo did in a chat counts only from the machine that has it, under its own key, even while
// chat tokens are only logged.
describe.each(["on", "off"])("what Rigo typed, answered or deleted (chat tokens %s)", (tokens) => {
  const FLAG = { HUB_FLAG_c4d4c7ec8059: "on" };
  const A = { authorization: `Bearer ${KEY_A}` };
  const THEIRS = asChat(DEV, chatToken(KEY_A, DEV));
  const write = (body) =>
    hub.call(`/fleet/workitems/${DEV}`, {
      method: "POST",
      headers: THEIRS,
      body: { by: "agent", ...body },
    });
  const approval = (item) =>
    write({
      op: "block",
      item,
      kind: "approval",
      type: "blocking",
      text: "Drop the old color column?",
      options: ["Approve: removes it", "Decline: keeps it"],
      rec: "Approve",
      changes: "The table",
    });
  const spoke = (headers, extra = {}) =>
    hub.call("/fleet/spoke", {
      method: "POST",
      headers,
      body: {
        environmentId: ENV_A,
        threadId: DEV,
        id: `m-${Math.random()}`,
        kind: "message",
        text: "approved",
        at: "2999-01-01T00:00:00.000Z", // the hub takes the earlier of this and its own clock
        ageMs: 0,
        sentAs: "turn_start",
        ...extra,
      },
    });
  const open = async () => {
    const { body } = await hub.call(`/fleet/workitems/${DEV}`);
    return body.items.filter((item) => item.blocked && !item.blocked.answeredAt).length;
  };
  let hub;
  beforeAll(async () => {
    hub = await startHub(tokens, { env: FLAG });
    await hub.catalog([ENV_A, ENV_B]);
    await hub.report(ENV_A, KEY_A, [DEV]);
    await hub.report(ENV_B, KEY_B, [OTHER]);
    await hub.create(DEV, THEIRS);
    expect((await approval("#1")).status).toBe(200);
    expect(await open()).toBe(1);
  });
  afterAll(() => hub?.stop());

  it("refuses a chat's token, no key, another machine's key, and another machine's chat", async () => {
    const other = { authorization: `Bearer ${KEY_B}` };
    for (const [headers, extra] of [
      [THEIRS],
      [{}],
      [other],
      [{ authorization: `Bearer ${KEY_X}` }],
      [other, { environmentId: ENV_B }],
    ])
      expect((await spoke(headers, extra)).status).toBe(403);
    expect(await open()).toBe(1);
  });

  it("approves nothing for a message typed elsewhere, earlier, or saying more", async () => {
    await hub.report(ENV_A, KEY_A, [DEV, "thread:third-thread-0090"]);
    await spoke(A, { threadId: "thread:third-thread-0090" });
    await spoke(A, { ageMs: 3_600_000 });
    await spoke(A, { sentAs: "queued_turn" });
    await spoke(A, { sentAs: undefined });
    await spoke(A, { text: "approved, but not yet" });
    expect(await open()).toBe(1);
  });

  it("approves the one open approval once, even when the report comes twice", async () => {
    const answer = await spoke(A, { id: "m-1" });
    expect(answer.body.pressed).toMatch(/^Approve on /);
    expect(await open()).toBe(0);
    await approval("#1");
    expect((await spoke(A, { id: "m-1" })).body.pressed).toBeUndefined();
    expect(await open()).toBe(1);
  });

  it("takes a chat's asks down only on its own machine's word that it was deleted", async () => {
    const report = (environmentId, key, extra) =>
      hub.call("/fleet/chats", {
        method: "POST",
        headers: { authorization: `Bearer ${key}` },
        body: { environmentId, machine: environmentId, projects: [], threads: [], ...extra },
      });
    await report(ENV_A, KEY_A, {});
    await report(ENV_B, KEY_B, { deletedThreads: [DEV] });
    expect(await open()).toBe(1);
    await report(ENV_A, KEY_A, { deletedThreads: [DEV] });
    expect(await open()).toBe(0);
    expect((await hub.call(`/fleet/workitems/${DEV}`)).body.items).toHaveLength(1);
  });

  it("makes the Deploy press for a typed deploy, from this machine's key only", async () => {
    await hub.signIn();
    const record = (await hub.call("/fleet/desknotes")).body;
    const doc = { schemaVersion: 1, apps: {}, ...JSON.parse(record.document) };
    const at = "2999-01-01T00:00:00.000Z";
    const look = { id: "t2", kind: "test", by: "agent", at, text: "Look" };
    const state = doc.workItems[DEV];
    delete state.items[0].blocked;
    state.items.push({
      id: "wi_2",
      number: 2,
      title: "Passed",
      status: "done",
      flagged: true,
      comments: [
        look,
        { ...look, id: "r2", kind: "result", by: "Rigo", testId: "t2", outcome: "pass" },
      ],
    });
    state.nextNumber = 3;
    const saved = await hub.call("/fleet/desknotes", {
      method: "PUT",
      headers: hub.rigo(),
      body: { baseVersion: record.version, document: JSON.stringify(doc) },
    });
    expect(saved.status).toBe(200);
    const deploys = async () => (await hub.call(`/fleet/workitems/${DEV}`)).body.deploys ?? [];
    // Nothing says since when this release is on offer until the chat's next write.
    expect((await spoke(A, { text: "deploy" })).body.pressed).toBeNull();
    await write({ op: "comment", item: "#1", kind: "note", text: "Ready" });
    expect((await spoke(THEIRS, { text: "deploy" })).status).toBe(403);
    expect((await spoke(A, { text: "should we deploy?" })).body.pressed).toBeUndefined();
    await spoke(A, { text: "deploy", sentAs: "queued_turn" });
    expect(await deploys()).toEqual([]);
    const answer = await spoke(A, { text: "deploy", id: "m-deploy" });
    expect(answer.body.pressed).toMatch(/^Deploy on Release /);
    expect(await deploys()).toMatchObject([{ status: "requested", items: [2] }]);
    await spoke(A, { text: "deploy", id: "m-deploy" });
    expect(await deploys()).toHaveLength(1);
  });
});
