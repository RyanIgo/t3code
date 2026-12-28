// Living docs through the real hub: tabs edited in place, each change a version file,
// restore, the doc's live stream, and nothing of it while the flag is off.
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

const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };
const hubs = [];

async function startHub(flag) {
  const data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-234-"));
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
        HUB_WHO_MAY: "off",
        HUB_CHAT_TOKENS: "off",
        HUB_GITHUB_TOKEN: "",
        "HUB_FLAG_a8d2673e2932-ok": flag,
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
  const hub = { child, data, url: (path) => `http://127.0.0.1:${port}${path}` };
  hub.json = async (path, init) => {
    const response = await fetch(hub.url(path), { headers: HEADERS, ...init });
    return { status: response.status, body: await response.json() };
  };
  hubs.push(hub);
  return hub;
}

let on;
let off;
beforeAll(async () => {
  on = await startHub("on");
  off = await startHub("off");
});
afterAll(() => {
  for (const hub of hubs) {
    hub.child.kill();
    NodeFS.rmSync(hub.data, { recursive: true, force: true });
  }
});

const post = (body) => ({ method: "POST", body: JSON.stringify(body) });

describe("living docs, flag on", () => {
  let id;
  it("publishes a doc with the four charter tabs and keeps version 1 as its own file", async () => {
    const made = await on.json("/fleet/artifacts", post({ kind: "doc", title: "Charter #226" }));
    expect(made.status).toBe(201);
    id = made.body.id;
    const file = NodePath.join(on.data, "artifacts", `${id}-versions`, "1.json");
    const record = JSON.parse(NodeFS.readFileSync(file, "utf8"));
    expect(record).toMatchObject({
      doc: id,
      version: 1,
      change: "published",
      by: "rigo@example.com",
    });
    expect(record.tabs.map((tab) => tab.key)).toEqual(["charter", "plan", "sketches", "notes"]);
  });

  it("edits one tab in place as a new version, with who made it", async () => {
    const edited = await on.json(
      `/fleet/artifacts/${id}/tabs/plan`,
      post({ html: "<p>M8 building</p>", author: "M8 helper", baseVersion: 1 }),
    );
    expect(edited.body).toEqual({ id, version: 2 });
    const doc = await on.json(`/fleet/artifacts/${id}`);
    expect(doc.body.tabs.find((tab) => tab.key === "plan").html).toBe("<p>M8 building</p>");
    expect(doc.body.versions.at(-1)).toMatchObject({
      version: 2,
      change: "tab",
      tab: "plan",
      author: "M8 helper",
    });
  });

  it("refuses an edit on top of a version older than that tab's last change", async () => {
    const stale = await on.json(
      `/fleet/artifacts/${id}/tabs/plan`,
      post({ html: "<p>other</p>", baseVersion: 1 }),
    );
    expect(stale.status).toBe(409);
  });

  it("tells an open doc page about a change as it happens", async () => {
    const controller = new AbortController();
    const stream = await fetch(on.url(`/fleet/artifacts/${id}/events`), {
      headers: HEADERS,
      signal: controller.signal,
    });
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    const reader = stream.body.getReader();
    await reader.read(); // hello
    await on.json(`/fleet/artifacts/${id}/tabs/notes`, post({ html: "<p>note</p>" }));
    let seen = "";
    while (!seen.includes("event: version"))
      seen += new TextDecoder().decode((await reader.read()).value);
    expect(seen).toContain('"version":3');
    controller.abort();
  });

  it("restores an earlier version as the newest, keeping everything after it", async () => {
    const restored = await on.json(`/fleet/artifacts/${id}/restore`, post({ version: 1 }));
    expect(restored.body).toEqual({ id, version: 4, restoredFrom: 1 });
    const doc = await on.json(`/fleet/artifacts/${id}`);
    expect(doc.body.tabs.find((tab) => tab.key === "plan").html).toBe("");
    const two = await on.json(`/fleet/artifacts/${id}/versions/2`);
    expect(two.body.tabs.find((tab) => tab.key === "plan").html).toBe("<p>M8 building</p>");
    const list = await on.json(`/fleet/artifacts/${id}/versions`);
    expect(list.body.versions.map((v) => v.change)).toEqual([
      "published",
      "tab",
      "tab",
      "restored",
    ]);
  });

  it("serves the doc as its own page with the tabs, not as raw HTML", async () => {
    const page = await fetch(on.url(`/a/${id}`), {
      headers: { ...HEADERS, "sec-fetch-dest": "iframe" },
    });
    expect(page.headers.get("content-security-policy")).toMatch(/^sandbox /);
    const html = await page.text();
    expect(html).toContain("window.__DOC__=");
    expect(html).toContain("Charter #226");
  });

  it("leaves html pages as they were", async () => {
    const made = await on.json(
      "/fleet/artifacts",
      post({ kind: "html", title: "Plain", html: "<p>x</p>" }),
    );
    const tab = await on.json(`/fleet/artifacts/${made.body.id}/tabs/plan`, post({ html: "y" }));
    expect(tab.status).toBe(404);
  });
});

describe("living docs, flag off", () => {
  it("refuses a doc, as before the change", async () => {
    const made = await off.json("/fleet/artifacts", post({ kind: "doc", title: "Charter" }));
    expect(made.status).toBe(400);
  });
});
