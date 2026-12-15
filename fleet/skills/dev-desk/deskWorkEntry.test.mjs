// desk.mjs reads a chat's own work entry (GET /fleet/work/<thread>) for the repo-page
// lookup, `agent title` and `backlog take`, and falls back to the whole-notes GET on a hub
// without the route (404 with its flag off, 405 text from an older hub).
import * as NodeChildProcess from "node:child_process";
import * as NodeHttp from "node:http";

import { afterEach, describe, expect, it } from "vite-plus/test";

const DESK = new URL("./desk.mjs", import.meta.url).pathname;
const OWN = "thread:helper-chat-0173";
const LEAD = "thread:dev-thread-0173";

let server = null;
afterEach(() => server?.close());

/** A stand-in hub. `mode`: "route" serves the new read, "off" answers 404, "old" 405 text. */
async function fakeHub(mode, work) {
  const requests = [];
  server = NodeHttp.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      requests.push({ method: req.method, url: req.url, body: raw ? JSON.parse(raw) : null });
      const json = (status, body) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const workPath = `/fleet/work/${encodeURIComponent(OWN)}`;
      if (req.url === workPath && req.method === "GET") {
        if (mode === "off") return json(404, { error: "not-on" });
        if (mode === "old") {
          res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
          return res.end("Method not allowed");
        }
        const own = work[OWN] ?? null;
        const lead = own?.parent ? work[own.parent] : null;
        return json(200, {
          thread: OWN,
          work: own,
          parent: lead ? { thread: own.parent, role: lead.role, app: lead.app } : null,
        });
      }
      if (req.url === "/fleet/desknotes" && req.method === "GET")
        return json(200, { version: 1, document: JSON.stringify({ apps: {}, work }) });
      if (req.url === "/fleet/projects/demo" && req.method === "GET")
        return json(200, { backlog: { now: [], next: [], later: [], parked: [] } });
      if (req.url === "/fleet/projects/demo/backlog/b1" && req.method === "POST")
        return json(200, { ok: true });
      if (req.url === "/fleet/records/demo/developer/title" && req.method === "POST")
        return json(200, { title: { text: JSON.parse(raw).title } });
      json(404, { error: `fake hub has no ${req.method} ${req.url}` });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { requests, url: `http://127.0.0.1:${server.address().port}` };
}

/** Runs desk.mjs as chat OWN (async: the fake hub runs in this process). */
const desk = (url, args) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      process.execPath,
      [DESK, ...args],
      {
        encoding: "utf8",
        env: { ...process.env, T3CODE_THREAD_ID: OWN, T3CODE_HUB_TOKEN: "", T3_FLEET_HUB_URL: url },
      },
      (error, stdout, stderr) => resolve({ status: error ? (error.code ?? 1) : 0, stdout, stderr }),
    );
  });

const paths = (requests) => requests.map((request) => `${request.method} ${request.url}`);
const WHOLE = "GET /fleet/desknotes";
const OWN_READ = `GET /fleet/work/${encodeURIComponent(OWN)}`;

const DEVELOPER = { [OWN]: { role: "developer", app: "demo", items: [] } };
const HELPER = {
  [OWN]: { role: "helper", parent: LEAD, items: [] },
  [LEAD]: { role: "developer", app: "demo", items: [] },
};

describe.each([
  ["route", false],
  ["off", true],
  ["old", true],
])("hub %s", (mode, fallsBack) => {
  const expectReads = (requests) => {
    expect(paths(requests)).toContain(OWN_READ);
    if (fallsBack) expect(paths(requests)).toContain(WHOLE);
    else expect(paths(requests)).not.toContain(WHOLE);
  };

  it("finds this chat's repo page for `backlog list`", async () => {
    const hub = await fakeHub(mode, DEVELOPER);
    const result = await desk(hub.url, ["backlog", "list"]);
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatch(/^now \(0\):/m);
    expect(paths(hub.requests)).toContain("GET /fleet/projects/demo");
    expectReads(hub.requests);
  });

  it("takes a backlog item as this chat's role", async () => {
    const hub = await fakeHub(mode, DEVELOPER);
    const result = await desk(hub.url, ["backlog", "take", "b1"]);
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatch(/b1 is yours \(developer\)/);
    expect(hub.requests.find((request) => request.method === "POST")?.body).toEqual({
      agent: "developer",
    });
    expectReads(hub.requests);
  });

  it("sets `agent title` on a helper's dev thread from its parent's role and app", async () => {
    const hub = await fakeHub(mode, HELPER);
    const result = await desk(hub.url, ["agent", "title", "Hub reads"]);
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatch(/demo developer: title is now "Hub reads"/);
    expectReads(hub.requests);
  });
});

describe("a refusal from the new read", () => {
  it("fails with the hub's reason instead of falling back", async () => {
    const hub = await fakeHub("route", DEVELOPER);
    server.removeAllListeners("request");
    server.on("request", (req, res) => {
      hub.requests.push({ method: req.method, url: req.url });
      res.writeHead(403, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Refused: a chat reads only its own entry." }));
    });
    const result = await desk(hub.url, ["backlog", "take", "b1"]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/reads only its own entry/);
    expect(paths(hub.requests)).not.toContain(WHOLE);
  });
});
