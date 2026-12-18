// The real end-of-turn hook against a running hub with the flag on.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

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

const CHAT = "thread:dev-chat-0200";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };

let hub;
let serve;
let data;
let port;
let servePort;

/** The real desk.mjs `asks --hook`, as Claude's Stop hook runs it, after a reply of `text`. */
const hook = (text, { again = false } = {}) => {
  const transcript = NodePath.join(data, `transcript-${Math.random()}.jsonl`);
  NodeFS.writeFileSync(
    transcript,
    [
      { type: "user", timestamp: "2026-12-18T12:00:00.000Z", message: { content: "go on" } },
      { type: "assistant", message: { content: [{ type: "text", text }] } },
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n"),
  );
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      process.execPath,
      [new URL("../skills/dev-desk/desk.mjs", import.meta.url).pathname, "asks", "--hook"],
      {
        env: {
          ...process.env,
          HOME: data,
          T3_FLEET_HUB_URL: `http://127.0.0.1:${servePort}`,
          T3CODE_THREAD_ID: CHAT,
        },
      },
      (_error, stdout) => resolve(stdout.trim() ? JSON.parse(stdout) : null),
    );
    child.stdin.end(JSON.stringify({ transcript_path: transcript, stop_hook_active: again }));
  });
};

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-200-"));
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
        HUB_FLAG_e0a98a70c669: "on",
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
});

afterAll(() => {
  hub?.kill();
  serve?.close();
  if (data) NodeFS.rmSync(data, { recursive: true, force: true });
});

const cardLines = async () =>
  (await (await fetch(`http://127.0.0.1:${port}/fleet/items-home`, { headers: LOGIN })).json())
    .next;

describe("the Next line, hook to card (#200)", () => {
  it("asks for the Next line in the end-of-turn answer", async () => {
    const answer = await (
      await fetch(`http://127.0.0.1:${port}/fleet/asks/${encodeURIComponent(CHAT)}`, {
        headers: LOGIN,
      })
    ).json();
    expect(answer.nextLine).toEqual({ on: true, backed: false });
  });

  it("sends a reply with no Next line back once, and not on its continuation", async () => {
    const first = await hook("Done: the table is live.");
    expect(first?.decision).toBe("block");
    expect(first?.reason).toContain("no Next line");
    expect(await hook("Done: the table is live.", { again: true })).toBeNull();
  });

  it("sends back a Next (me) that no helper or release backs", async () => {
    const answer = await hook("Done.\n\nNext (me): I'll check it tonight — you'll hear by 9");
    expect(answer?.reason).toContain("no helper or release is running");
  });

  it("lets a good line through and puts it on the chat's card", async () => {
    expect(
      await hook("Done.\n\nNext: nothing waiting on you. Start #21 Export? (rec: yes)"),
    ).toBeNull();
    expect((await cardLines())?.[CHAT]).toMatchObject({
      kind: "idle",
      text: "nothing waiting on you. Start #21 Export? (rec: yes)",
    });
  });
});
