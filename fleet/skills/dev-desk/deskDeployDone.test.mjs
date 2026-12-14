// deploy done checks the hub's server build against the bound batch's release commit, and fails
// closed: any lookup it can't complete refuses, and only --server-skip gets past.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

const DESK = new URL("./desk.mjs", import.meta.url).pathname;
const CHAT = "thread:dev-thread-0001";
const MISSING = "0123456789abcdef0123456789abcdef01234567";
const cleanups = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function tempDir() {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "deploy-done-"));
  cleanups.push(() => NodeFS.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A fleet repo at commit A, then B with new server code; the checkout is left at A. */
function fleetRepo() {
  const root = tempDir();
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

const items = (release) => ({
  deploys: [{ id: "d1", status: "running", batch: "b1" }],
  batches: [{ id: "b1", number: 27, status: "approved", release: { commit: release } }],
});

/**
 * A hub whose Work Items GET answers `workItems` ({ status, raw } or a body) and whose meta.json
 * answers `meta` (same shape). POSTs are recorded.
 */
async function fakeHub({ workItems, meta }) {
  const posts = [];
  const answer = (res, spec) => {
    const { status = 200, raw } = spec && "raw" in spec ? spec : { raw: JSON.stringify(spec) };
    res.writeHead(status, { "content-type": "application/json" });
    res.end(raw);
  };
  const server = NodeHttp.createServer((req, res) => {
    if (req.url === "/fleet/server/main/meta.json") return answer(res, meta);
    if (req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        posts.push(JSON.parse(body));
        answer(res, { ok: true });
      });
      return;
    }
    answer(res, workItems);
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
    const hub = await fakeHub({ workItems: items(b), meta: { commit: a } });
    const result = await deployDone(root, hub.url);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`so ${b.slice(0, 10)} isn't live`);
    expect(hub.posts).toEqual([]);
  });

  it("records it once the hub's build has the release's server code", async () => {
    const { root, b } = fleetRepo();
    const hub = await fakeHub({ workItems: items(b), meta: { commit: b } });
    const result = await deployDone(root, hub.url);
    expect(result.status).toBe(0);
    expect(hub.posts.map((post) => post.op)).toEqual(["deploy-done"]);
  });

  it("records a skip with its reason, without any lookup", async () => {
    const { root } = fleetRepo();
    const hub = await fakeHub({ workItems: { status: 503, raw: "{}" }, meta: { status: 503 } });
    const result = await deployDone(root, hub.url, ["--server-skip", "web-only hotfix"]);
    expect(result.status).toBe(0);
    expect(hub.posts[0].text).toBe("went out (server build skipped: web-only hotfix)");
  });

  it("records a release from a repo with no server build", async () => {
    const root = tempDir();
    const git = (...args) => NodeChildProcess.execFileSync("git", args, { cwd: root }).toString();
    git("init", "-q");
    git("-c", "user.email=t@e", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x");
    const head = git("rev-parse", "HEAD").trim();
    const hub = await fakeHub({ workItems: items(head), meta: { status: 404, raw: "{}" } });
    const result = await deployDone(root, hub.url);
    expect(result.status).toBe(0);
    expect(hub.posts.map((post) => post.op)).toEqual(["deploy-done"]);
  });

  // Every way the check can't complete: refused with a reason, nothing posted.
  const refusals = [
    {
      name: "the Work Items GET answers 503 (JSON body)",
      hub: () => ({ workItems: { status: 503, raw: '{"error":"busy"}' } }),
      says: "it answered 503",
    },
    {
      name: "the Work Items GET answers 404",
      hub: () => ({ workItems: { status: 404, raw: '{"error":"no chat"}' } }),
      says: "it answered 404",
    },
    {
      name: "the Work Items GET answers bad JSON",
      hub: () => ({ workItems: { status: 200, raw: "<html>proxy</html>" } }),
      says: "unreadable answer",
    },
    {
      name: "there is no running deploy",
      hub: ({ b }) => ({
        workItems: { ...items(b), deploys: [{ id: "d1", status: "done", batch: "b1" }] },
      }),
      says: "no running deploy",
    },
    {
      name: "the running deploy's batch is missing",
      hub: ({ b }) => ({ workItems: { ...items(b), batches: [] } }),
      says: "isn't on the hub",
    },
    {
      name: "the batch has no release commit",
      hub: () => ({
        workItems: { ...items("x"), batches: [{ id: "b1", number: 27, status: "approved" }] },
      }),
      says: "no recorded release commit",
    },
    {
      name: "the release commit can't be fetched",
      hub: () => ({ workItems: items(MISSING) }),
      says: "couldn't be fetched",
    },
    {
      name: "meta.json answers 404",
      hub: ({ b }) => ({ workItems: items(b), meta: { status: 404, raw: "{}" } }),
      says: "meta.json: the hub answered 404",
    },
    {
      name: "meta.json answers 503",
      hub: ({ b }) => ({ workItems: items(b), meta: { status: 503, raw: "{}" } }),
      says: "meta.json: the hub answered 503",
    },
    {
      name: "meta.json is bad JSON",
      hub: ({ b }) => ({ workItems: items(b), meta: { status: 200, raw: "not json" } }),
      says: "Couldn't read the hub's server build",
    },
    {
      name: "meta.json has no commit",
      hub: ({ b }) => ({ workItems: items(b), meta: { version: "1" } }),
      says: "meta.json has no commit",
    },
    {
      name: "the server build's commit can't be found",
      hub: ({ b }) => ({ workItems: items(b), meta: { commit: MISSING } }),
      says: "isn't a commit in this checkout",
    },
  ];
  it.each(refusals)("refuses when $name", async ({ hub: spec, says }) => {
    const repo = fleetRepo();
    const hub = await fakeHub(spec(repo));
    const result = await deployDone(repo.root, hub.url);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(says);
    expect(result.stderr).toContain("--server-skip");
    expect(hub.posts).toEqual([]);
  });

  it("refuses when the hub can't be reached", async () => {
    const { root } = fleetRepo();
    const result = await deployDone(root, "http://127.0.0.1:9");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Couldn't read this chat's deploys");
  });

  it("refuses outside a git checkout", async () => {
    const { b } = fleetRepo();
    const hub = await fakeHub({ workItems: items(b), meta: { commit: b } });
    const result = await deployDone(tempDir(), hub.url);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("from a checkout of the repo");
    expect(hub.posts).toEqual([]);
  });
});
