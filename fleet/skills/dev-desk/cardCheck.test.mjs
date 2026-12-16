// `items test` opens the card's link before posting: nothing reaches the hub unless the page showed
// the text. desk.mjs runs against a stand-in hub and a stand-in browser script; the last block runs
// the real one (fleet/dev-look.mjs) where Chromium is installed.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { cardProblem, openCards, optionValues, withSignIn } from "./cardCheck.mjs";

const DESK = new URL("./desk.mjs", import.meta.url).pathname;
const REPO = new URL("../../../", import.meta.url).pathname;
const CHAT = "thread:dev-thread-0187";
const SCREEN = "http://localhost:5293/sheets/A-101";
const PICTURE = `${"c".repeat(24)}.png`;

const good = {
  text: "Rotate sheet A-101\n1. Press Rotate → it turns",
  pass: "- It turns",
  previews: [SCREEN],
  see: ["Sheet A-101"],
};

describe("a card's wording", () => {
  it.each([
    ["two screens", { previews: [SCREEN, `${SCREEN}/b`] }, /one --preview/],
    ["a link in the steps", { text: `Sheet A-101\n1. Open ${SCREEN}` }, /No links in the steps/],
    ["a bare host in a step", { text: "Sheet A-101\n1. Open box.tail1.ts.net" }, /No links/],
    ["a link in --pass", { pass: "see https://example.com/x" }, /No links/],
    ["no expected text", { see: [] }, /--see/],
    ["a short text", { see: ["Sheet A-101", "A-1"] }, /too short/],
    [
      "an example it doesn't name",
      { text: "Rotation works\n1. Press Rotate" },
      /names the example/,
    ],
    [
      "an example named only later",
      { text: "Rotate\n1. Press\n2. Sheet A-101" },
      /names the example/,
    ],
    ["--see and --unchecked", { unchecked: "Excel" }, /not both/],
    ["--unchecked without a reason", { see: [], unchecked: " " }, /needs the reason/],
    ["--screen without a reason", { screen: "" }, /needs why/],
    ["no text", { text: "" }, /what to check/],
  ])("refuses %s", (_, change, error) => {
    expect(cardProblem({ ...good, ...change })).toMatch(error);
  });

  it.each([
    ["the example in step 1", { text: "Rotation\n1. On sheet  a-101, press Rotate" }],
    ["more texts than the example", { see: ["Sheet A-101", "Rotated 90°"] }],
    ["a file name that isn't a link", { text: "Sheet A-101\n1. Download plan.pdf" }],
    ["an unchecked card with its reason", { see: [], unchecked: "Excel add-in" }],
    ["a page that is the thing tested", { screen: "Home itself changed" }],
    ["no --pass", { pass: undefined }],
  ])("allows %s", (_, change) => {
    const text = change.text?.replace("On sheet  a-101", "On Sheet  A-101");
    expect(cardProblem({ ...good, ...change, ...(text ? { text } : {}) })).toBeNull();
  });

  it("reads every --see, and not a value that looks like one", () => {
    expect(optionValues(["1", "--see", "a", "--pass", "--see", "--see", "b"], "--see")).toEqual([
      "a",
      "b",
    ]);
  });

  it("puts the sign-in first, worded for the place, once", () => {
    const text = "Sheet A-101\n1. Press Rotate\n2. Press Save";
    const phone = withSignIn(text, "phone");
    expect(phone.split("\n")).toEqual([
      "Sheet A-101",
      expect.stringMatching(/^1\. If it asks, tap Sign in/),
      "2. Press Rotate",
      "3. Press Save",
    ]);
    expect(withSignIn(text, "computer")).toMatch(/click Sign in/);
    expect(withSignIn(phone, "phone")).toBe(phone);
    // The example may still be named in what was step 1.
    const named = withSignIn("Rotate\n1. Open Sheet A-101", "phone");
    expect(cardProblem({ ...good, text: named })).toBeNull();
  });

  it("lists only the cards still waiting for Rigo", () => {
    const test = (id, extra) => ({ id, kind: "test", ...extra });
    const comments = [
      test("a"),
      test("b"),
      test("c", { withdrawnAt: "x" }),
      { id: "r", kind: "result", testId: "b" },
    ];
    expect(openCards({ status: "test", comments }).map((card) => card.id)).toEqual(["a"]);
    expect(openCards({ status: "done", comments })).toEqual([]);
    expect(openCards({ status: "test", stashed: true, comments })).toEqual([]);
  });
});

let dir;
let server;
beforeEach(() => {
  dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "card-check-"));
});
afterEach(() => {
  server?.close();
  server = null;
  NodeFS.rmSync(dir, { recursive: true, force: true });
});

const serve = async (handler) => {
  server = NodeHttp.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
};

const run = (args, env) =>
  new Promise((resolve) => {
    NodeChildProcess.execFile(
      process.execPath,
      args,
      { env: { PATH: process.env.PATH, HOME: dir, ...env }, encoding: "utf8" },
      (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }),
    );
  });

describe("items test", () => {
  let requests;
  let items;
  const pictures = () => requests.filter((r) => r.url === "/fleet/workpages/images");
  const posts = () => requests.filter((r) => r.method === "POST" && r.url.includes("workitems"));

  /** Runs desk.mjs; `answer` is what the stand-in browser script says it saw. */
  async function desk(args, answer = { ok: true }) {
    const hub = await serve((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : null;
        requests.push({ method: req.method, url: req.url, body });
        res.writeHead(200, { "content-type": "application/json" });
        if (req.url === "/fleet/workpages/images") res.end(JSON.stringify({ id: PICTURE }));
        else if (req.method === "GET") res.end(JSON.stringify({ items }));
        else res.end(JSON.stringify({ item: { number: 1, title: "Sheets" } }));
      });
    });
    NodeFS.mkdirSync(NodePath.join(dir, "fleet"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(dir, "fleet", "dev-look.mjs"),
      `import { appendFileSync, writeFileSync } from "node:fs";
appendFileSync(${JSON.stringify(NodePath.join(dir, "looks"))}, JSON.stringify(process.argv.slice(2)) + "\\n");
const answer = ${JSON.stringify(answer)};
if (answer.ok) writeFileSync(process.argv[3], "png");
console.log("SEEN " + JSON.stringify(answer));`,
    );
    return run([DESK, "items", ...args, "--chat", CHAT], {
      T3_FLEET_HUB_URL: hub,
      T3_FLEET_REPO: dir,
    });
  }
  const looks = () =>
    NodeFS.existsSync(NodePath.join(dir, "looks"))
      ? NodeFS.readFileSync(NodePath.join(dir, "looks"), "utf8")
          .trim()
          .split("\n")
          .map((entry) => JSON.parse(entry))
      : [];
  const base = ["test", "1", good.text, "--build", "a1b2c3d", "--preview", SCREEN];

  beforeEach(() => {
    requests = [];
    items = [];
  });

  it("posts the card with its check and picture once the page showed the text", async () => {
    const { code, stderr } = await desk([...base, "--see", "Sheet A-101", "--see", "Rotate"]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(looks()[0]).toEqual(
      expect.arrayContaining([SCREEN, "--see", "Sheet A-101", "Rotate", "--not-home"]),
    );
    expect(looks()[0]).not.toContain("--phone");
    expect(Buffer.from(pictures()[0].body.data, "base64").toString()).toBe("png");
    expect(posts()[0].body).toMatchObject({
      kind: "test",
      preview: SCREEN,
      images: [PICTURE],
      check: { url: SCREEN, see: ["Sheet A-101", "Rotate"], phone: false },
    });
  });

  it("checks a phone card at phone size", async () => {
    await desk([...base, "--see", "Sheet A-101", "--where", "phone"]);
    expect(looks()[0]).toContain("--phone");
    expect(posts()[0].body).toMatchObject({ where: "phone", check: { phone: true } });
  });

  it("posts nothing, not even the picture, when the text isn't there", async () => {
    const { code, stderr } = await desk([...base, "--see", "Sheet A-101"], {
      ok: false,
      error: 'Not on the page: "Sheet A-101". It shows: Sign in',
    });
    expect(code).toBe(1);
    expect(stderr).toMatch(/Not posted\..*shows: Sign in/);
    expect(requests).toEqual([]);
  });

  it("posts an unchecked card with its reason and opens nothing", async () => {
    const { code } = await desk([...base, "--unchecked", "Needs Excel", "--signin"]);
    expect(code).toBe(0);
    expect(looks()).toEqual([]);
    expect(posts()[0].body).toMatchObject({ unchecked: "Needs Excel" });
    expect(posts()[0].body.text).toMatch(/1\. If it asks, click Sign in/);
    expect(posts()[0].body.check).toBeUndefined();
  });

  it("--signin takes no value: the option after it still counts", async () => {
    await desk([...base, "--signin", "--see", "Sheet A-101"]);
    expect(posts()[0].body.check.see).toEqual(["Sheet A-101"]);
  });

  const savedCard = (extra = {}) => ({
    id: "card00001",
    kind: "test",
    text: good.text,
    preview: SCREEN,
    build: "a1b2c3d",
    where: "phone",
    check: { at: "x", see: ["Sheet A-101"], phone: true },
    ...extra,
  });

  it("--replace checks again with what the card already has", async () => {
    items = [{ id: "i1", number: 1, status: "test", comments: [savedCard()] }];
    const { code, stderr } = await desk(["test", "1", "--replace", "card0", "--build", "b2c3d4e"]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(looks()[0]).toEqual(expect.arrayContaining([SCREEN, "Sheet A-101", "--phone"]));
    expect(posts()[0].body).toMatchObject({
      op: "replace-test",
      build: "b2c3d4e",
      images: [PICTURE],
      check: { see: ["Sheet A-101"] },
    });
  });

  it("recheck opens every open card, tells the agent what failed and writes nothing", async () => {
    items = [
      {
        id: "i1",
        number: 1,
        status: "test",
        comments: [savedCard(), savedCard({ id: "card00002", check: null, unchecked: "Excel" })],
      },
    ];
    const ok = await desk(["recheck"]);
    expect(ok.code).toBe(0);
    expect(ok.stdout).toMatch(/OK #1 card card0000.*\nNOT CHECKED .*Excel\n1 checked, 0 failed/);
    server.close();
    const bad = await desk(["recheck"], { ok: false, error: "Not on the page" });
    expect(bad.code).toBe(1);
    expect(bad.stdout).toMatch(/FAILED #1 card/);
    expect(bad.stderr).toMatch(/Don't ask Rigo/);
    expect(requests.every((request) => request.method === "GET")).toBe(true);
    expect(requests.every((request) => !request.url.includes("reader=agent"))).toBe(true);
  });
});

describe("fleet/dev-review.sh --fresh-data", () => {
  it("says it did nothing while the preview runs, instead of passing silently", async () => {
    const state = NodePath.join(dir, "t3-fleet-dev");
    NodeFS.mkdirSync(state, { recursive: true });
    // This test's own process stands in for the running preview hub; the script only asks if it lives.
    NodeFS.writeFileSync(NodePath.join(state, "hub.pid"), String(process.pid));
    NodeFS.writeFileSync(NodePath.join(state, "url"), "http://localhost:5740");
    const env = { XDG_CACHE_HOME: dir, T3_FLEET_DEV_SCOPED: "1" };
    const script = NodePath.join(REPO, "fleet", "dev-review.sh");
    const start = (args) =>
      new Promise((resolve) => {
        NodeChildProcess.execFile(
          "bash",
          [script, "start", ...args],
          { env: { PATH: process.env.PATH, HOME: dir, ...env }, encoding: "utf8" },
          (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr }),
        );
      });
    const fresh = await start(["--fresh-data"]);
    expect(fresh.code).toBe(1);
    expect(fresh.stderr).toMatch(/did nothing.*stop.*test data and its sign-in/);
    expect((await start([])).stdout).toMatch(/Already running/);
  });
});

const chromium = (() => {
  try {
    const require = NodeModule.createRequire(NodePath.join(REPO, "apps/web/package.json"));
    const cache =
      process.env.PLAYWRIGHT_BROWSERS_PATH ??
      NodePath.join(NodeOS.homedir(), ".cache", "ms-playwright");
    require.resolve("playwright");
    return NodeFS.readdirSync(cache).some((name) => name.startsWith("chromium")) ? cache : null;
  } catch {
    return null;
  }
})();

// Needs Playwright's Chromium, which not every machine has.
describe.skipIf(chromium === null)("the browser check itself", () => {
  const site = () =>
    serve((req, res) => {
      const pages = {
        "/": "<nav>Drawings</nav><script>setTimeout(() => document.body.append('Pinned: Sheet B-200'), 900)</script>",
        "/sheets/A-101": "<nav>Drawings</nav><h1>Sheet <b>A-101</b></h1><p hidden>Secret note</p>",
        "/sheets/B-200": "<nav>Drawings</nav><h1>Sheet B-200</h1>",
        "/moves":
          "<h1>Sheet C-300</h1><script>setTimeout(() => location.replace('/'), 700)</script>",
      };
      const html = pages[req.url];
      res.writeHead(html ? 200 : 404, { "content-type": "text/html" });
      res.end(`<!doctype html><title>Site</title><body>${html ?? "Sheet A-101 not found"}`);
    });
  const look = async (url, ...args) => {
    const out = NodePath.join(dir, `shot-${args.length}-${url.replace(/\W/g, "")}.png`);
    const { stdout, stderr } = await run(
      [NodePath.join(REPO, "fleet", "dev-look.mjs"), url, out, "--within", "3000", ...args],
      { XDG_CACHE_HOME: dir, PLAYWRIGHT_BROWSERS_PATH: chromium },
    );
    const line = /^SEEN (.+)$/m.exec(stdout)?.[1];
    if (!line) throw new Error(stderr || stdout);
    return { ...JSON.parse(line), picture: NodeFS.existsSync(out) };
  };

  it("passes the right screen and takes its picture, two runs at once", async () => {
    const base = await site();
    const both = await Promise.all([
      look(`${base}/sheets/A-101`, "--see", "Sheet A-101", "--not-home"),
      look(`${base}/sheets/B-200`, "--see", "Sheet B-200"),
    ]);
    expect(both).toMatchObject([
      { ok: true, picture: true },
      { ok: true, picture: true },
    ]);
  });

  it("refuses text the home page shows, even when it loads late", async () => {
    const base = await site();
    expect(await look(`${base}/sheets/B-200`, "--see", "Sheet B-200", "--not-home")).toMatchObject({
      ok: false,
      picture: false,
      error: expect.stringMatching(/home page/),
    });
  });

  it("takes the home page when it is the thing tested", async () => {
    const base = await site();
    expect(
      await look(`${base}/`, "--see", "Pinned: Sheet B-200", "--not-home", "--home-is-it"),
    ).toMatchObject({ ok: true });
  });

  it("refuses a page that answers an error, even one that shows the words", async () => {
    const base = await site();
    expect(await look(`${base}/sheets/zz`, "--see", "Sheet A-101")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/answered 404/),
    });
  });

  it("refuses hidden text and a page that moves on, saying what showed", async () => {
    const base = await site();
    const [hidden, moved] = await Promise.all([
      look(`${base}/sheets/A-101`, "--see", "Secret note"),
      look(`${base}/moves`, "--see", "Sheet C-300"),
    ]);
    expect(hidden).toMatchObject({ ok: false, error: expect.stringMatching(/shows: Drawings/) });
    expect(moved).toMatchObject({ ok: false, error: expect.stringMatching(/Sheet C-300/) });
  });
});
