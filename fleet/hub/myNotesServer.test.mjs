// Rigo's notes over HTTP. Only his signed-in hub page reads or writes them; a chat's request
// (an agent's token, its thread header) is refused even when it carries his cookie, and the notes
// never appear in the notes document agents read.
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
let cookie = "";

const page = {
  "content-type": "application/json",
  "tailscale-user-login": "rigo@example.com",
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
};
const agent = {
  "content-type": "application/json",
  "tailscale-user-login": "rigo@example.com",
  "x-t3-thread": "thread-agent",
  "x-t3-chat-token": "made-up-token",
};
const SECRET = "Rigo's private thought about the bid board";
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);

const call = async (path, { method = "GET", headers = page, body } = {}) => {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, text: await response.text(), headers: response.headers };
};

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-216-"));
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

const setupCode = () => {
  const line = output.split("\n").find((entry) => entry.includes('"setupCode"'));
  return line ? JSON.parse(line).setupCode : null;
};

describe("Rigo's notes over HTTP (#216)", () => {
  it("refuses everyone while the hub has no password", async () => {
    expect((await call("/fleet/my-notes")).status).toBe(403);
  });

  it("serves only his signed-in page; an agent's token is refused, even with his cookie", async () => {
    const set = await call("/fleet/signin/password", {
      method: "POST",
      body: { password: "rigo's choice", setupCode: setupCode() },
    });
    expect(set.status).toBe(200);
    cookie = (set.headers.get("set-cookie") ?? "").split(";")[0];
    expect(cookie).toMatch(/^hub_rigo=/);
    const rigo = { ...page, cookie };

    const image = await call("/fleet/my-notes/images", {
      method: "POST",
      headers: rigo,
      body: { data: PNG.toString("base64") },
    });
    expect(image.status).toBe(200);
    const imageId = JSON.parse(image.text).id;

    const saved = await call("/fleet/my-notes", {
      method: "POST",
      headers: rigo,
      body: { thread: "thread-agent", title: "Bid board", text: SECRET, images: [imageId] },
    });
    expect(saved.status).toBe(200);
    const note = JSON.parse(saved.text).note;
    expect(note).toMatchObject({ thread: "thread-agent", text: SECRET, status: "active" });

    const mine = await call("/fleet/my-notes?thread=thread-agent", { headers: rigo });
    expect(mine.status).toBe(200);
    expect(JSON.parse(mine.text).notes.map((n) => n.id)).toEqual([note.id]);
    expect((await call(`/fleet/my-notes/images/${imageId}`, { headers: rigo })).status).toBe(200);

    // An agent: its chat's token and thread, with and without his cookie stolen along.
    for (const headers of [agent, { ...agent, cookie }, { ...page, "x-t3-thread": "t" }]) {
      for (const path of [
        "/fleet/my-notes",
        "/fleet/my-notes?thread=thread-agent",
        `/fleet/my-notes/images/${imageId}`,
      ]) {
        const refused = await call(path, { headers });
        expect(refused.status).toBe(403);
        expect(refused.text).not.toContain(SECRET);
      }
      const write = await call("/fleet/my-notes", {
        method: "POST",
        headers,
        body: { id: note.id, text: "overwritten" },
      });
      expect(write.status).toBe(403);
    }
    // No cookie at all (the machine's own Tailscale login, as every agent has).
    expect((await call("/fleet/my-notes", { headers: page })).status).toBe(403);

    // Never in the notes document, the change feed or the chat's Artifacts list.
    for (const path of [
      "/fleet/desknotes",
      "/fleet/changes?since=0",
      "/fleet/store-export",
      "/fleet/chat-artifacts?thread=thread-agent",
    ]) {
      const read = await call(path, { headers: agent });
      expect(read.text).not.toContain(SECRET);
    }
  });

  it("archives and deletes on his word", async () => {
    const rigo = { ...page, cookie };
    const created = JSON.parse(
      (
        await call("/fleet/my-notes", {
          method: "POST",
          headers: rigo,
          body: { thread: "t2", text: "temp" },
        })
      ).text,
    ).note;
    const archived = await call("/fleet/my-notes", {
      method: "POST",
      headers: rigo,
      body: { id: created.id, status: "archived" },
    });
    expect(JSON.parse(archived.text).note.status).toBe("archived");
    expect(
      (await call(`/fleet/my-notes?id=${created.id}`, { method: "DELETE", headers: rigo })).status,
    ).toBe(200);
    expect(
      JSON.parse((await call("/fleet/my-notes?thread=t2", { headers: rigo })).text).notes,
    ).toEqual([]);
  });
});
