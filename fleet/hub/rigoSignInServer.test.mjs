// #81: the running hub refuses a first password sent with hub-page headers but no setup code, takes
// it once with the code from its own log, and never returns the code from any answer.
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

const pageHeaders = {
  "content-type": "application/json",
  "tailscale-user-login": "rigo@example.com",
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
};

async function post(path, body) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST",
    headers: pageHeaders,
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-81-"));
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
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  // Resolves on the hub's "listening" log line; rejects if it exits first.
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

const loggedCode = () => {
  const line = output.split("\n").find((entry) => entry.includes('"setupCode"'));
  return line ? JSON.parse(line).setupCode : null;
};

describe("first hub password over HTTP (#81)", () => {
  it("refuses page headers without the code, takes the logged code once, never returns it", async () => {
    const code = loggedCode();
    expect(code).toMatch(/^[\w-]{12}$/);

    const state = await fetch(`http://127.0.0.1:${port}/fleet/signin`, { headers: pageHeaders });
    const stateText = await state.text();
    expect(JSON.parse(stateText)).toEqual({ passwordSet: false, signedIn: false });

    const noCode = await post("/fleet/signin/password", { password: "agent's choice" });
    expect(noCode.status).toBe(403);
    expect(noCode.text).toContain("setup code");

    const wrong = await post("/fleet/signin/password", {
      password: "agent's choice",
      setupCode: "not-the-code",
    });
    expect(wrong.status).toBe(403);

    const right = await post("/fleet/signin/password", {
      password: "rigo's choice",
      setupCode: code,
    });
    expect(right.status).toBe(200);

    const again = await post("/fleet/signin/password", {
      password: "agent's choice",
      setupCode: code,
    });
    expect(again.status).toBe(403);

    for (const answer of [stateText, noCode.text, wrong.text, right.text, again.text])
      expect(answer).not.toContain(code);
    expect(NodeFS.readFileSync(NodePath.join(data, "rigo-auth.json"), "utf8")).not.toContain(code);
  });
});
