// Check-ins on the running hub: GET /fleet/needs says which asks alert now and which wait for the
// next check-in, and when that check-in is.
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

const DEV = "thread:dev-thread-0001";
const LOGIN = { "tailscale-user-login": "rigo@example.com" };

async function hubCall(path, { method = "GET", headers = {}, body } = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { "content-type": "application/json", ...LOGIN, ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
const items = (chat, body, headers) =>
  hubCall(`/fleet/workitems/${chat}`, { method: "POST", headers, body });
const fromChat = (chat) => ({ "x-t3-thread": chat });

beforeAll(async () => {
  data = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hub-check-ins-"));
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
        HUB_WHO_MAY: "on",
        HUB_FLAG_4abcd79b80d9: "on",
        HUB_FLAG_306f395d7de6: "on",
        // Not a chat-token test: tokens are off here (chatTokensServer covers them).
        HUB_CHAT_TOKENS: "off",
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

describe("check-ins on the running hub", () => {
  it("tags a stopped chat now and a question the agent goes on past for the check-in", async () => {
    const made = await items(DEV, { op: "create", title: "Leveling export" }, fromChat(DEV));
    expect(made.status).toBe(200);
    const { item } = made.body;
    const blocked = await items(
      DEV,
      {
        op: "block",
        item: item.id,
        kind: "stuck",
        text: "Need the Procore key",
        type: "blocking",
        by: "agent",
      },
      fromChat(DEV),
    );
    expect(blocked.status).toBe(200);
    const asked = await items(
      DEV,
      {
        op: "ask-general",
        text: "Keep nightly exports 14 or 30 days?",
        options: ["14 days: smaller disk", "30 days: more history"],
        type: "question",
        rec: "14 days",
        changes: "How long nightly exports are kept",
        by: "agent",
      },
      fromChat(DEV),
    );
    expect(asked.status).toBe(200);
    const view = (await hubCall("/fleet/needs")).body;
    const when = Object.fromEntries(view.needs.map((need) => [need.text, need.when]));
    expect(when).toEqual({
      "Need the Procore key": "now",
      "Keep nightly exports 14 or 30 days?": "checkin",
    });
    expect(view.checkIn).toMatchObject({ zone: "America/New_York", now: 1, checkin: 1 });
    expect(["9:00", "12:30", "4:00"]).toContain(view.checkIn.next.time);
    expect(view.checkIn.next.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe("#231: a milestone that finishes early on the running hub", () => {
  it("shows under the check-in until its check-in, with its charter", async () => {
    const MILESTONES = "thread:dev-thread-0002";
    const charter = (
      await items(
        MILESTONES,
        {
          op: "create",
          type: "feature",
          title: "Charter: feedback cycle",
          details: "CHARTER (feature)\nDefaults: check-ins at 9:00, 12:30 and 4:00 | tell Rigo",
        },
        fromChat(MILESTONES),
      )
    ).body.item;
    const made = await items(
      MILESTONES,
      {
        op: "create",
        type: "feature",
        title: "M4 Milestone check-ins",
        // Due well ahead, so the merge below is always before its planned check-in.
        details: `Charter: #${charter.number}\nDue: 2099-01-05 12:30\nCheck-ins: 9:00, 12:30, 16:00, 18:00`,
      },
      fromChat(MILESTONES),
    );
    const milestone = made.body.item;
    let view = (await hubCall("/fleet/needs")).body;
    expect(view.checkIn.early).toEqual([]);
    // A milestone's own times never become everyone's phone check-ins.
    expect(view.checkIn.times).toEqual(["09:00", "12:30", "16:00"]);
    const noted = await items(
      MILESTONES,
      {
        op: "comment",
        item: milestone.id,
        kind: "note",
        text: "Merged into the dev branch at abc1234: check-ins follow milestone times",
      },
      fromChat(MILESTONES),
    );
    expect(noted.status).toBe(200);
    view = (await hubCall("/fleet/needs")).body;
    expect(view.checkIn.early).toHaveLength(1);
    expect(view.checkIn.early[0]).toMatchObject({
      threadId: MILESTONES,
      item: { number: milestone.number, title: "M4 Milestone check-ins" },
      milestone: "M4",
      charter: { number: charter.number },
      fresh: true,
    });
    const [finish] = view.checkIn.early;
    expect(Date.parse(finish.checkIn.at)).toBeGreaterThan(Date.parse(finish.at));
  });
});
