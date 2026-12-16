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

import { cardProblem, landedElsewhere, openCards, optionValues, withSignIn } from "./cardCheck.mjs";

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
    ["a text longer than the hub keeps", { see: ["x".repeat(301)] }, /at most 300/],
    [
      "an old card's own words with a link in them",
      { text: `Sheet A-101\n1. Open ${SCREEN}`, kept: true },
      /old card's own text .* Rewrite it/,
    ],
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

describe("where a link ended", () => {
  const FLEET = "https://box.tail1.ts.net:8740";
  it.each([
    ["the same address", SCREEN, SCREEN],
    ["an ending slash", SCREEN, `${SCREEN}/`],
    ["values the page added", `${SCREEN}?rev=2`, `${SCREEN}?zoom=1&rev=2`],
    ["an anchor the page added", SCREEN, `${SCREEN}#notes`],
    ["a #/route with a value added", `${SCREEN}/#/jobs/42`, `${SCREEN}/#/jobs/42?tab=log`],
    [
      "a chat's item at phone size",
      `${FLEET}/e1/t1?item=3`,
      `${FLEET}/hub/items?thread=t1&env=e1&item=3`,
    ],
    ["a repo's item in its chat", `${FLEET}/repos/t3code/items/3`, `${FLEET}/e1/t1?item=3`],
  ])("takes %s", (_, link, landed) => {
    expect(landedElsewhere(link, landed)).toBeNull();
  });

  it.each([
    ["the list above", SCREEN, "http://localhost:5293/sheets"],
    ["another host", SCREEN, "http://localhost:5740/sheets/A-101"],
    ["a sign-in route", SCREEN, `${SCREEN}#/login`],
    ["another #/route", `${SCREEN}/#/jobs/42`, `${SCREEN}/#/jobs`],
    ["a #/route's value gone", `${SCREEN}/#/jobs?id=4`, `${SCREEN}/#/jobs`],
    ["a value changed", `${SCREEN}?rev=2`, `${SCREEN}?rev=1`],
    ["a value gone", `${SCREEN}?rev=2`, SCREEN],
    ["another item", `${FLEET}/e1/t1?item=3`, `${FLEET}/hub/items?thread=t1&env=e1&item=4`],
    ["another chat", `${FLEET}/e1/t1?item=3`, `${FLEET}/hub/items?thread=t2&env=e1&item=3`],
    ["another machine", `${FLEET}/e1/t1?item=3`, `${FLEET}/hub/items?thread=t1&env=e2&item=3`],
    ["no item", `${FLEET}/e1/t1?item=3`, `${FLEET}/hub/items?thread=t1&env=e1`],
    ["the chat without its item", `${FLEET}/repos/t3code/items/3`, `${FLEET}/e1/t1`],
    [
      "the repo item of another chat",
      `${FLEET}/repos/t3code/items/3?chat=t2`,
      `${FLEET}/e1/t1?item=3`,
    ],
    ["nowhere it says", SCREEN, undefined],
  ])("refuses %s", (_, link, landed) => {
    expect(landedElsewhere(link, landed)).toContain(landed ?? "didn't say");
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
  let hubAnswers;
  const pictures = () => requests.filter((r) => r.url === "/fleet/workpages/images");
  const posts = () => requests.filter((r) => r.method === "POST" && r.url.includes("workitems"));

  /** Runs desk.mjs; `answer` is what the stand-in browser script says it saw (text: as is). */
  async function desk(args, answer = { ok: true }) {
    const hub = await serve((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        const body = raw ? JSON.parse(raw) : null;
        requests.push({ method: req.method, url: req.url, body });
        res.writeHead(200, { "content-type": "application/json" });
        if (req.url === "/fleet/whoami") res.end(JSON.stringify(hubAnswers.whoami));
        else if (req.url === "/fleet/workpages/images") res.end(JSON.stringify({ id: PICTURE }));
        else if (req.method === "GET") res.end(JSON.stringify({ items }));
        else {
          const item = { number: 1, title: "Sheets" };
          const preview = body.preview ?? items[0]?.comments[0]?.preview;
          const id = body.test ?? "card00009";
          const comment = { ...body, id, preview, ...hubAnswers.kept };
          res.end(JSON.stringify({ item, comment }));
        }
      });
    });
    NodeFS.mkdirSync(NodePath.join(dir, "fleet"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(dir, "fleet", "dev-look.mjs"),
      `import { appendFileSync, writeFileSync } from "node:fs";
appendFileSync(${JSON.stringify(NodePath.join(dir, "looks"))}, JSON.stringify(process.argv.slice(2)) + "\\n");
const answer = ${JSON.stringify(answer)};
if (answer.ok) writeFileSync(process.argv[3], "png");
const said = { url: process.argv[2], ...answer };
console.log("SEEN " + (typeof answer === "string" ? answer : JSON.stringify(said)));`,
    );
    return run([DESK, "items", ...args, "--chat", CHAT], {
      T3_FLEET_HUB_URL: hub,
      T3_FLEET_REPO: dir,
      TMPDIR: dir,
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
    hubAnswers = { whoami: { owner: true, cardChecks: true }, kept: {} };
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
    expect(requests.map((request) => request.url)).toEqual(["/fleet/whoami"]);
  });

  it("posts nothing when the link ended on another address", async () => {
    const landed = "http://localhost:5293/sheets";
    const { code, stderr } = await desk([...base, "--see", "Sheet A-101"], {
      ok: true,
      url: landed,
    });
    expect(code).toBe(1);
    expect(stderr).toContain(`moved on to another address: ${landed}`);
    expect([...pictures(), ...posts()]).toEqual([]);
  });

  it("opens and posts nothing on a hub that can't keep checks", async () => {
    hubAnswers.whoami = { owner: true };
    const see = ["--see", "Sheet A-101"];
    const posted = await desk([...base, ...see]);
    expect(posted.code).toBe(1);
    expect(posted.stderr).toMatch(/can't keep a card's check/);
    server.close();
    items = [{ id: "i1", number: 1, status: "test", comments: [savedCard()] }];
    for (const extra of [see, ["--unchecked", "Needs Excel"]]) {
      const replaced = await desk(["test", "1", "--replace", "card0", ...extra]);
      expect(replaced.code).toBe(1);
      server.close();
    }
    expect(looks()).toEqual([]);
    expect([...pictures(), ...posts()]).toEqual([]);
  });

  it.each([
    ["another picture", { images: [`${"d".repeat(24)}.png`] }],
    ["no check", { check: null }],
    ["another link", { preview: `${SCREEN}/b` }],
  ])("takes the card back off when the hub kept %s", async (_, kept) => {
    hubAnswers.kept = kept;
    const { code, stdout, stderr } = await desk([...base, "--see", "Sheet A-101"]);
    expect(code).toBe(1);
    expect(stdout).not.toMatch(/done/);
    expect(stderr).toMatch(/didn't keep.*withdrawn/);
    expect(posts()[1].body).toMatchObject({ op: "withdraw-test", item: "1", test: "card00009" });
  });

  it("an answer that can't be read is a failed check, and leaves no temp folder", async () => {
    items = [{ id: "i1", number: 1, status: "test", comments: [savedCard(), savedCard()] }];
    for (const answer of ['{"ok":tr', "null", '{"url":"x"}']) {
      const { code, stdout } = await desk(["recheck"], answer);
      expect(code).toBe(1);
      expect(stdout).toMatch(/FAILED .*can't be read[^]*FAILED .*can't be read[^]*2 failed/);
      server.close();
    }
    const temp = NodeFS.readdirSync(dir).filter((name) => name.startsWith("t3-card-"));
    expect(temp).toEqual([]);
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
        "/listed":
          "<nav>Sheet D-400</nav><aside>Sheet D-400</aside><div data-side-list>Sheet D-400</div><h1>Sheets</h1>",
        "/late-list":
          "<h1>Sheet E-500</h1><script>history.replaceState(null, '', '/sheets')</script>",
        "/crumbs": "<nav aria-label='Breadcrumb'>Sheets › Sheet H-800</nav>",
        "/gone": "<nav>Drawings</nav><h1>Sheet F-600 not found</h1>",
        "/gone-item": `<p>${"Other words. ".repeat(40)}</p><div>Sheet F-600 isn't in this chat's list on this hub.</div>`,
        "/gone-marked": `<h1>Sheet F-600</h1><p>${"Other words. ".repeat(40)}</p><p data-not-found>It may be another chat's.</p>`,
        "/outlined": "<body style='background:#fff'><h1>Sheet G-700</h1>",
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
    return { ...JSON.parse(line), picture: NodeFS.existsSync(out), file: out };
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

  it("refuses a link that ends on another address, though it shows the words", async () => {
    const base = await site();
    expect(await look(`${base}/late-list`, "--see", "Sheet E-500")).toMatchObject({
      ok: false,
      picture: false,
      error: expect.stringContaining(`${base}/sheets (asked for`),
    });
  });

  it("doesn't count words in a menu or side list", async () => {
    const base = await site();
    expect(await look(`${base}/listed`, "--see", "Sheet D-400")).toMatchObject({
      ok: false,
      picture: false,
      error: expect.stringMatching(/side lists don't count/),
    });
    // Breadcrumbs say which screen is open.
    expect(await look(`${base}/crumbs`, "--see", "Sheet H-800")).toMatchObject({ ok: true });
  });

  it("refuses a not-found page that names the example, unless that page is tested", async () => {
    const base = await site();
    for (const path of ["/gone", "/gone-item", "/gone-marked"])
      expect(await look(`${base}${path}`, "--see", "Sheet F-600")).toMatchObject({
        ok: false,
        picture: false,
        error: expect.stringMatching(/not-found or error page/),
      });
    expect(await look(`${base}/gone`, "--see", "Sheet F-600 not found")).toMatchObject({
      ok: true,
    });
  });

  it("outlines what it saw in the picture", async () => {
    const base = await site();
    const shot = await look(`${base}/outlined`, "--see", "Sheet G-700");
    const require = NodeModule.createRequire(NodePath.join(REPO, "apps/web/package.json"));
    const browser = await require("playwright").chromium.launch();
    try {
      const page = await browser.newPage();
      const red = await page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0);
        const { data: dots } = context.getImageData(0, 0, image.width, image.height);
        let count = 0;
        for (let at = 0; at < dots.length; at += 4)
          if (dots[at] === 225 && dots[at + 1] === 29 && dots[at + 2] === 72) count += 1;
        return count;
      }, NodeFS.readFileSync(shot.file).toString("base64"));
      expect(red).toBeGreaterThan(500);
    } finally {
      await browser.close();
    }
  });
});
