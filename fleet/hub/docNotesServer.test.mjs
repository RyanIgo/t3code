// Doc editing through the real hub (a preview, its own PGlite): Rigo's page edits save directly and reach
// the doc's chat once per editing session; comments, replies, resolve and reopen; an agent's write
// over his words becomes a suggestion he accepts (a new version) or turns down.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

const pgliteThere = await import("@electric-sql/pglite").then(
  () => true,
  () => false,
);
const HEADERS = { "content-type": "application/json", "tailscale-user-login": "rigo@example.com" };

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = NodeNet.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function startHub(data) {
  const port = await freePort();
  const child = NodeChildProcess.spawn(
    process.execPath,
    [new URL("./server.mjs", import.meta.url).pathname],
    {
      env: {
        ...process.env,
        HUB_ENV: "preview",
        HUB_STORE: "sqlite",
        HUB_DATABASE_URL: "",
        HUB_DOC_EDIT_SESSION_MS: "200",
        HUB_PORT: String(port),
        HUB_CONNECTOR_PORT: String(await freePort()),
        HUB_DATA: data,
        HUB_WEB: data,
        HUB_OWNERS: "rigo@example.com",
        HUB_WHO_MAY: "off",
        HUB_CHAT_TOKENS: "off",
        HUB_GITHUB_TOKEN: "",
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
  return {
    output: () => output,
    url: (path) => `http://127.0.0.1:${port}${path}`,
    json: async (path, init) => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        headers: HEADERS,
        ...init,
      });
      const text = await response.text();
      return { status: response.status, body: text.startsWith("<") ? text : JSON.parse(text) };
    },
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", resolve);
        child.kill();
      }),
  };
}

const post = (body) => ({ method: "POST", body: JSON.stringify(body) });
const notices = async (hub, id) =>
  ((await hub.json(`/fleet/artifacts/${id}`)).body.submissions ?? []).filter((s) => s.notice);

describe.skipIf(!pgliteThere)("editing and commenting on a living doc (#249)", () => {
  let data;
  let hub;
  let id;
  beforeAll(async () => {
    data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-249-"));
    hub = await startHub(data);
    const made = await hub.json(
      "/fleet/artifacts",
      post({
        kind: "doc",
        title: "Charter #226",
        thread: { environmentId: "", threadId: "thread-dev" },
        tabs: [
          {
            key: "charter",
            title: "Charter",
            html: "<h2>Outcome</h2><p>I stay in the loop at every release.</p>",
          },
          {
            key: "plan",
            title: "Plan",
            html: "<p>At 7:30 the review names <b>today's focus</b>.</p>",
          },
          { key: "notes", title: "Notes", html: "" },
        ],
      }),
    );
    id = made.body.id;
  });
  afterAll(async () => {
    await hub?.stop();
    NodeFS.rmSync(data, { recursive: true, force: true });
  });

  it("serves the page with the editor on", async () => {
    const page = await hub.json(`/a/${id}?plain`);
    expect(page.body).toContain('"editing":true');
  });

  it("saves Rigo's page edit directly and tells the chat once per editing session", async () => {
    const first = await hub.json(
      `/fleet/artifacts/${id}/tabs/charter`,
      post({
        html: "<h2>Outcome</h2><p>I stay in the loop on every release.</p>",
        editor: "page",
        baseVersion: 1,
      }),
    );
    expect(first.body).toEqual({ id, version: 2 });
    const second = await hub.json(
      `/fleet/artifacts/${id}/tabs/charter`,
      post({
        html: "<h2>Outcome</h2><p>I stay in the loop on every release and question.</p>",
        editor: "page",
        baseVersion: 2,
      }),
    );
    expect(second.body.version).toBe(3);
    await expect.poll(async () => (await notices(hub, id)).length, { timeout: 5000 }).toBe(1);
    const [notice] = await notices(hub, id);
    expect(notice.text).toContain('Rigo edited "Charter #226" (v1 → v3)');
    expect(notice.text).toContain('- Charter: −"at"  +"on"');
    expect(notice.delivery.to.threadId).toBe("thread-dev");
  });

  it("turns an agent's write over his words into a suggestion; an empty tab it writes directly", async () => {
    const over = await hub.json(
      `/fleet/artifacts/${id}/tabs/plan`,
      post({ html: "<p>Rewritten by the agent.</p>", author: "Dev thread", baseVersion: 3 }),
    );
    expect(over.body).toMatchObject({ id, version: 3 });
    expect(over.body.suggested).toMatch(/^[a-f0-9]{12}$/);
    const doc = await hub.json(`/fleet/artifacts/${id}`);
    expect(doc.body.tabs.find((t) => t.key === "plan").html).toContain("today's focus");
    const empty = await hub.json(
      `/fleet/artifacts/${id}/tabs/notes`,
      post({ html: "<p>First notes.</p>", author: "Dev thread" }),
    );
    expect(empty.body).toEqual({ id, version: 4 });
  });

  it("an agent's whole publish keeps his tabs and suggests the changes", async () => {
    const again = await hub.json(`/fleet/artifacts/${id}`, {
      method: "PUT",
      body: JSON.stringify({
        kind: "doc",
        title: "Charter #226",
        author: "Dev thread",
        tabs: [{ key: "charter", title: "Charter", html: "<p>Agent's charter.</p>" }],
      }),
    });
    expect(again.body).toMatchObject({ id, version: 4, unchanged: true });
    expect(again.body.suggested).toHaveLength(1);
    const doc = await hub.json(`/fleet/artifacts/${id}`);
    expect(doc.body.tabs.map((t) => t.key)).toEqual(["charter", "plan", "notes"]);
  });

  let thread;
  it("a comment on words reaches the chat; the agent answers in the thread without a message back", async () => {
    const made = await hub.json(
      `/fleet/artifacts/${id}/comments`,
      post({
        tab: "plan",
        quote: "today's focus",
        body: "Add the overnight failures here too.",
        editor: "page",
      }),
    );
    expect(made.status).toBe(201);
    thread = made.body.comment.comment_id;
    expect(made.body.comment).toMatchObject({
      tab: "plan",
      quote: "today's focus",
      channel: "hub",
      author: null,
    });
    const all = await notices(hub, id);
    expect(all.at(-1).text).toContain(`--reply ${thread}`);
    const answer = await hub.json(
      `/fleet/artifacts/${id}/comments`,
      post({ parent: thread, body: "Yes, adding it.", author: "Dev thread" }),
    );
    expect(answer.body.comment).toMatchObject({
      parent_id: thread,
      channel: "agent",
      author: "Dev thread",
    });
    expect((await notices(hub, id)).length).toBe(all.length);
  });

  it("refuses a comment on words that aren't there", async () => {
    const wrong = await hub.json(
      `/fleet/artifacts/${id}/comments`,
      post({ tab: "plan", quote: "not in the tab", body: "?", editor: "page" }),
    );
    expect(wrong.status).toBe(400);
  });

  it("resolves and reopens a thread, and a reply reopens it too", async () => {
    await hub.json(
      `/fleet/artifacts/${id}/comments/${thread}`,
      post({ action: "resolve", editor: "page" }),
    );
    let notes = (await hub.json(`/fleet/artifacts/${id}/comments`)).body;
    expect(notes.comments.find((c) => c.comment_id === thread).resolved_at).toBeTruthy();
    await hub.json(
      `/fleet/artifacts/${id}/comments/${thread}`,
      post({ action: "reopen", editor: "page" }),
    );
    notes = (await hub.json(`/fleet/artifacts/${id}/comments`)).body;
    expect(notes.comments.find((c) => c.comment_id === thread).resolved_at).toBeNull();
    await hub.json(
      `/fleet/artifacts/${id}/comments/${thread}`,
      post({ action: "resolve", editor: "page" }),
    );
    await hub.json(
      `/fleet/artifacts/${id}/comments`,
      post({ parent: thread, body: "One more thing", editor: "page" }),
    );
    notes = (await hub.json(`/fleet/artifacts/${id}/comments`)).body;
    expect(notes.comments.find((c) => c.comment_id === thread).resolved_at).toBeNull();
  });

  it("accepting a suggestion changes only its words, as a new version; it can't be decided twice", async () => {
    const made = await hub.json(
      `/fleet/artifacts/${id}/suggestions`,
      post({
        tab: "plan",
        find: "today's focus",
        replace: "today's focus and overnight failures",
        note: "From your comment",
        author: "Dev thread",
      }),
    );
    expect(made.status).toBe(201);
    const sid = made.body.suggestion.suggestion_id;
    const accepted = await hub.json(
      `/fleet/artifacts/${id}/suggestions/${sid}`,
      post({ action: "accept", editor: "page" }),
    );
    expect(accepted.body).toEqual({ id: sid, status: "accepted", version: 5 });
    const doc = await hub.json(`/fleet/artifacts/${id}`);
    expect(doc.body.tabs.find((t) => t.key === "plan").html).toBe(
      "<p>At 7:30 the review names <b>today's focus and overnight failures</b>.</p>",
    );
    const again = await hub.json(
      `/fleet/artifacts/${id}/suggestions/${sid}`,
      post({ action: "decline", editor: "page" }),
    );
    expect(again.status).toBe(409);
    expect((await notices(hub, id)).at(-1).text).toContain("accepted your suggested edit");
  });

  it("turning down the whole-tab suggestion leaves the tab as it is", async () => {
    const notes = (await hub.json(`/fleet/artifacts/${id}/comments`)).body;
    const whole = notes.suggestions.find((s) => s.channel === "tab" && s.tab === "plan");
    expect(whole.status).toBe("open");
    const declined = await hub.json(
      `/fleet/artifacts/${id}/suggestions/${whole.suggestion_id}`,
      post({ action: "decline", editor: "page" }),
    );
    expect(declined.body.status).toBe("declined");
    const doc = await hub.json(`/fleet/artifacts/${id}`);
    expect(doc.body.version).toBe(5);
  });
});

describe.skipIf(!pgliteThere)("diagram tabs (#253)", () => {
  let data;
  let hub;
  let id;
  beforeAll(async () => {
    data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-253-"));
    hub = await startHub(data);
    const made = await hub.json(
      "/fleet/artifacts",
      post({
        kind: "doc",
        title: "Charter #253",
        thread: { environmentId: "", threadId: "thread-dev" },
        tabs: [{ key: "charter", title: "Charter", html: "<p>Diagrams.</p>" }],
      }),
    );
    id = made.body.id;
  });
  afterAll(async () => {
    await hub?.stop();
    NodeFS.rmSync(data, { recursive: true, force: true });
  });

  it("draws diagram tabs from Mermaid the hub serves, and a box's comment reaches the chat (#253)", async () => {
    const page = await hub.json(`/a/${id}?plain`);
    expect(page.body).toContain('"diagrams":true');
    const mermaid = await fetch(hub.url("/fleet/artifacts/mermaid.js"), { headers: HEADERS });
    expect(mermaid.status).toBe(200);
    expect(mermaid.headers.get("content-type")).toContain("javascript");
    await mermaid.arrayBuffer();
    const src = "flowchart LR\n    page([Doc page]) --> hub[Hub server]\n";
    const html = `<pre class="mermaid">${src.replace(/>/g, "&gt;")}</pre>`;
    const made = await hub.json(
      `/fleet/artifacts/${id}/tabs/diagram`,
      post({ html, title: "Back-end flow", editor: "page" }),
    );
    expect(made.status).toBe(200);
    const comment = await hub.json(
      `/fleet/artifacts/${id}/comments`,
      post({ tab: "diagram", quote: "hub[Hub server]", body: "Split this box.", editor: "page" }),
    );
    expect(comment.status).toBe(201);
    const told = (await notices(hub, id)).map((n) => n.text);
    expect(told.join("\n")).toContain("its words are Mermaid text");
  });
});
