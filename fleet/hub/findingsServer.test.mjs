// A running hub and the real desk tool: a finding reaches its chat once, also over a restart, the
// agent answers it, only the auditor Rigo allowed closes it, and Rigo's list never has it. With the
// flag off it stays on his list as before.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { chatToken } from "./chatTokens.mjs";

const AUDITOR = "thread:auditor-chat-0193";
const DEV = "thread:dev-thread-0193";
const GONE = "thread:archived-chat-0193";
const KEY = "fake-key-zbook-0000000000000000000000000000000";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };
const JSON_TYPE = { "content-type": "application/json" };

const listen = (server) =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
const freePort = async () => {
  const probe = NodeHttp.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
};

/** Starts a hub on `data` with the flag `flag`; its machine reports the chats and takes messages. */
async function startHub(data, flag) {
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
        HUB_CHAT_TOKENS: "on",
        HUB_CHATS_KNOWN_MS: "1",
        HUB_FLAG_72ae20d850af: flag,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  const waiting = new Set();
  /** Resolves once the hub's log has `text`. */
  const logged = (text) =>
    new Promise((resolve) => {
      const check = () => output.includes(text) && (waiting.delete(check), resolve());
      waiting.add(check);
      check();
    });
  const take = (chunk) => {
    output += chunk;
    for (const check of waiting) check();
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  const exited = new Promise((resolve) => child.once("exit", resolve));
  await Promise.race([
    logged("hub listening"),
    exited.then((code) => Promise.reject(new Error(`hub exited (${code}):\n${output}`))),
  ]);
  const call = async (path, { headers = {}, body } = {}) => {
    const answer = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: body ? "POST" : "GET",
      headers: { ...JSON_TYPE, ...LOGIN, ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: answer.status, body: await answer.json() };
  };
  // Stands in for Tailscale Serve: adds the login the desk tool never sends.
  const serve = NodeHttp.createServer((req, res) => {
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
  const servePort = await listen(serve);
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
            T3CODE_HUB_TOKEN: chatToken(KEY, chat),
          },
        },
        (_error, stdout, stderr) => resolve(stdout + stderr),
      );
    });
  const thread = (id, more = {}) => ({ id, title: id, projectId: "p1", status: "idle", ...more });
  // Says it collects before it reports, so the chat can be woken the moment it is known.
  const wakes = async () => (await call("/fleet/wake?environmentId=env-zbook")).body.jobs;
  await wakes();
  const reported = await call("/fleet/chats", {
    headers: { authorization: `Bearer ${KEY}` },
    body: {
      environmentId: "env-zbook",
      machine: "zbook",
      projects: [{ id: "p1", title: "cfevans/t3code" }],
      threads: [thread(AUDITOR), thread(DEV), thread(GONE, { archivedAt: "2026-12-16T10:00:00Z" })],
    },
  });
  expect(reported.status).toBe(200);
  return {
    call,
    desk,
    wakes,
    logged,
    async [Symbol.asyncDispose]() {
      serve.close();
      child.kill();
      await exited;
    },
  };
}

/** A hub's data folder where Rigo has allowed the auditor and the repo has a developer agent. */
function dataFolder() {
  const path = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-193-"));
  const document = {
    schemaVersion: 1,
    work: { [DEV]: { role: "developer", app: "Hub" }, [GONE]: { role: "frontend", app: "Hub" } },
    workItems: { [DEV]: { app: "Hub", nextNumber: 1, items: [] } },
    hubSettings: { auditor: { thread: AUDITOR, at: "2026-12-10T10:00:00Z" } },
  };
  NodeFS.writeFileSync(
    NodePath.join(path, "desknotes.json"),
    JSON.stringify({ version: 1, document: JSON.stringify(document) }),
  );
  // The machine's key and chats, as its first report would have enrolled them.
  NodeFS.writeFileSync(
    NodePath.join(path, "catalog.json"),
    JSON.stringify({
      version: 1,
      document: JSON.stringify({ schemaVersion: 1, targets: [{ environmentId: "env-zbook" }] }),
    }),
  );
  return { path, [Symbol.dispose]: () => NodeFS.rmSync(path, { recursive: true, force: true }) };
}

const fileIt = (hub, claim, chat, severity = "false-claim") =>
  hub.desk(
    AUDITOR,
    "audit",
    "finding",
    severity,
    claim,
    "--evidence",
    "older build",
    "--origin",
    "t3code#4",
    "--chat",
    chat,
  );

describe("auditor findings on a running hub", () => {
  it("reach the agent once over a restart, and only the auditor closes them", async () => {
    using data = dataFolder();
    let id;
    {
      await using hub = await startHub(data.path, "on");
      const filed = await fileIt(hub, "Said it is live", DEV);
      id = /Filed (\w+)/.exec(filed)?.[1];
      expect(id, filed).toBeDefined();
      await fileIt(hub, "Marked it done", GONE, "contract-break");
      await hub.logged("auditor findings sent");
      const needs = (await hub.call("/fleet/needs")).body;
      expect(needs.needs.filter((need) => need.finding)).toEqual([]);
      expect(needs.count.byRepo).toEqual({});
    }
    await using hub = await startHub(data.path, "on");
    // A third finding is the fence: once it is sent, the restarted hub has been over them all.
    await fileIt(hub, "Third claim", DEV);
    await hub.logged("auditor findings sent");
    const jobs = (await hub.wakes()).filter((job) => job.id.startsWith("fleet-wake:findings-"));
    expect(jobs.every((job) => job.threadId === DEV)).toBe(true);
    const told = jobs.map((job) => job.text).join("\n");
    for (const claim of ["Said it is live", "Marked it done", "Third claim"])
      expect(told.split(claim)).toHaveLength(2);
    expect(await hub.desk(DEV, "items", "show")).toContain("AUDITOR FINDINGS: 3 to answer");

    expect(await hub.desk(DEV, "audit", "close", id, "fine")).toMatch(/Only the auditor/);
    expect(
      await hub.desk(DEV, "finding", "fixed", id, "Corrected the note", "--evidence", "note n1"),
    ).toContain(`Answered ${id}`);
    expect(await hub.desk(AUDITOR, "audit", "send-back", id, "The note still says live")).toContain(
      "Sent",
    );
    expect(await hub.desk(DEV, "finding")).toContain("auditor: The note still says live");
    await hub.desk(DEV, "finding", "dispute", id, "It went live at 10:05");
    expect(await hub.desk(AUDITOR, "audit", "close", id, "It did", "--outcome", "wrong")).toContain(
      "Closed",
    );
    const list = (await hub.call("/fleet/accountability/findings")).body;
    expect(list.closed).toMatchObject([{ id, status: "wrong", closedBy: "auditor" }]);
    const summary = (await hub.call("/fleet/accountability/summary?since=2099-01-01")).body;
    expect(summary.stillOpen.map((finding) => finding.chat)).toEqual([DEV, DEV]);
  });

  it("stay on Rigo's list with the flag off", async () => {
    using data = dataFolder();
    await using hub = await startHub(data.path, "off");
    const filed = await fileIt(hub, "Said it is live", DEV);
    const id = /Filed (\w+)/.exec(filed)?.[1];
    const needs = (await hub.call("/fleet/needs")).body;
    expect(needs.needs.map((need) => need.finding)).toEqual([id]);
    expect(needs.count.byRepo.Hub.total).toBe(1);
    expect((await hub.call(`/fleet/workitems/${DEV}`)).body).not.toHaveProperty("findings");
    expect(await hub.desk(DEV, "finding")).toContain("Rigo closes them");
    expect(await hub.desk(DEV, "finding", "dispute", id, "No")).toMatch(/doesn't take answers/);
  });
});
