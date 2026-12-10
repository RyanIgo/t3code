// #95: `decide`, `decisions` and setting the chat's "waiting on you" line are refused with where
// to ask instead.
import * as NodeChildProcess from "node:child_process";
import * as NodeHttp from "node:http";
import * as NodeUtil from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const DESK = new URL("./desk.mjs", import.meta.url).pathname;
const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

const writes = [];
const hub = NodeHttp.createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/fleet/desknotes" && req.method === "GET") {
      const record = { version: 3, document: JSON.stringify({ work: {} }) };
      res.end(JSON.stringify(record));
      return;
    }
    if (req.url === "/fleet/desknotes" && req.method === "PUT") {
      writes.push(JSON.parse(body));
      res.end(JSON.stringify({ version: 4 }));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
});
let url = "";
beforeAll(async () => {
  await new Promise((done) => hub.listen(0, "127.0.0.1", done));
  url = `http://127.0.0.1:${hub.address().port}`;
});
afterAll(() => new Promise((done) => hub.close(done)));

async function desk(...args) {
  try {
    const { stdout, stderr } = await execFile(process.execPath, [DESK, ...args], {
      env: { ...process.env, T3CODE_THREAD_ID: "thread:chat-0001", T3_FLEET_HUB_URL: url },
    });
    return { status: 0, stdout, stderr };
  } catch (error) {
    return { status: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

describe("#95: one place to ask Rigo", () => {
  it("refuses decide and points at items ask / ask-general", async () => {
    const result = await desk("decide", "Ship it?", "--options", "Yes|No");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/"decide" is retired/);
    expect(result.stderr).toMatch(/items ask <#n>/);
    expect(result.stderr).toMatch(/items ask-general/);
  });

  it("refuses decisions", async () => {
    const result = await desk("decisions");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/"decisions" is retired/);
  });

  it("refuses setting the waiting line, and writes nothing", async () => {
    writes.length = 0;
    const result = await desk("waiting", "Approve the restart");
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/"waiting on you" line is retired/);
    expect(writes).toHaveLength(0);
  });

  it("still clears the waiting line", async () => {
    writes.length = 0;
    const result = await desk("waiting", "off");
    expect(result.status).toBe(0);
    expect(writes).toHaveLength(1);
  });
});
