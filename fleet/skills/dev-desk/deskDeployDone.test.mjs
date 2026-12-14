// deploy done checks the hub's server build against the bound batch's release commit.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

const DESK = new URL("./desk.mjs", import.meta.url).pathname;
const CHAT = "thread:dev-thread-0001";
const cleanups = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A fleet repo at commit A, then B with new server code; the checkout is left at A. */
function fleetRepo() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "deploy-done-"));
  cleanups.push(() => NodeFS.rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    NodeChildProcess.execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  const commit = (file, content) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, file), content);
    git("add", ".");
    git("commit", "-q", "-m", file);
    return git("rev-parse", "HEAD");
  };
  commit("fleet/build-server.sh", "#!");
  const a = commit("apps/server/a.ts", "1");
  const b = commit("apps/server/a.ts", "2");
  git("checkout", "-q", a);
  return { root, a, b };
}

/** A hub with one running deploy bound to a batch cut at `release`, its server build at `built`. */
async function fakeHub({ built, release }) {
  const posts = [];
  const server = NodeHttp.createServer((req, res) => {
    const json = (body) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/fleet/server/main/meta.json") return json({ commit: built });
    if (req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        posts.push(JSON.parse(body));
        json({ ok: true });
      });
      return;
    }
    json({
      deploys: [{ id: "d1", status: "running", batch: "b1" }],
      batches: [{ id: "b1", number: 27, status: "approved", release: { commit: release } }],
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => new Promise((resolve) => server.close(resolve)));
  return { url: `http://127.0.0.1:${server.address().port}`, posts };
}

const deployDone = (cwd, hub, extra = []) =>
  new Promise((resolve) => {
    const child = NodeChildProcess.spawn(
      process.execPath,
      [DESK, "items", "deploy", "done", "went out", "--chat", CHAT, ...extra],
      { cwd, env: { ...process.env, T3CODE_THREAD_ID: CHAT, T3_FLEET_HUB_URL: hub } },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => resolve({ status, stderr }));
  });

describe("deploy done and the machines' server build", () => {
  it("refuses from a checkout at A when the batch's release B has server code the build lacks", async () => {
    const { root, a, b } = fleetRepo();
    const hub = await fakeHub({ built: a, release: b });
    const result = await deployDone(root, hub.url);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`so ${b.slice(0, 10)} isn't live`);
    expect(hub.posts).toEqual([]);
  });

  it("records it once the hub's build has the release's server code", async () => {
    const { root, b } = fleetRepo();
    const hub = await fakeHub({ built: b, release: b });
    const result = await deployDone(root, hub.url);
    expect(result.status).toBe(0);
    expect(hub.posts.map((post) => post.op)).toEqual(["deploy-done"]);
  });

  it("records a skip with its reason", async () => {
    const { root, a, b } = fleetRepo();
    const hub = await fakeHub({ built: a, release: b });
    const result = await deployDone(root, hub.url, ["--server-skip", "web-only hotfix"]);
    expect(result.status).toBe(0);
    expect(hub.posts[0].text).toBe("went out (server build skipped: web-only hotfix)");
  });
});
