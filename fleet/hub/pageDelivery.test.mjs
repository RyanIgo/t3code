import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import {
  deliveryJobs,
  deliveryTarget,
  hasQueued,
  markDelivered,
  pageScreens,
  recordSubmission,
} from "./pageDelivery.mjs";

const chats = (threads, collecting = Object.keys(threads)) => ({
  thread: (id) => threads[id] ?? null,
  collects: (id) => collecting.includes(id),
});
const helper = { title: "#111 Mockup", machine: "mm-small", archived: false };

describe("deliveryTarget", () => {
  it("queues for the publishing chat when its machine collects, even after it finished", () => {
    expect(deliveryTarget({ thread: { threadId: "t1" } }, chats({ t1: helper }))).toEqual({
      status: "queued",
      to: { threadId: "t1", title: "#111 Mockup", machine: "mm-small" },
    });
  });

  it("says plainly why it can't be delivered", () => {
    expect(deliveryTarget({ thread: null }, chats({})).reason).toMatch(/doesn't record/);
    expect(deliveryTarget({ thread: { threadId: "gone" } }, chats({})).reason).toMatch(
      /isn't on any machine/,
    );
    expect(
      deliveryTarget({ thread: { threadId: "t1" } }, chats({ t1: { ...helper, archived: true } }))
        .reason,
    ).toMatch(/archived/);
    expect(deliveryTarget({ thread: { threadId: "t1" } }, chats({ t1: helper }, [])).reason).toBe(
      "mm-small isn't picking up hub messages right now.",
    );
  });
});

describe("recordSubmission", () => {
  const target = { status: "queued", to: { threadId: "t1", title: "x", machine: "m" } };

  it("six presses in five seconds are one send (#111, 2026-12-14)", () => {
    const artifact = { id: "a", title: "Mockup", submissions: [] };
    const presses = [54, 55, 56, 57, 58, 59].map((second, n) =>
      recordSubmission(artifact, {
        at: `2026-12-14T15:11:${second}.000Z`,
        by: "rigo",
        text: "marks",
        id: `id${n}`,
        target,
      }),
    );
    expect(artifact.submissions).toHaveLength(1);
    expect(presses.filter((press) => press.repeat)).toHaveLength(5);
    expect(presses[5].submission.delivery.id).toBe("fleet-wake:page-id0");
  });

  it("records a later or a changed send again", () => {
    const artifact = { id: "a", title: "Mockup", submissions: [] };
    const send = (at, text, id) => recordSubmission(artifact, { at, by: "rigo", text, id, target });
    send("2026-12-14T15:00:00.000Z", "marks", "1");
    send("2026-12-14T15:00:02.000Z", "other marks", "2");
    send("2026-12-14T15:00:30.000Z", "other marks", "3");
    expect(artifact.submissions.map((s) => s.delivery.id)).toEqual([
      "fleet-wake:page-1",
      "fleet-wake:page-2",
      "fleet-wake:page-3",
    ]);
  });
});

describe("deliveryJobs and markDelivered", () => {
  it("hands queued sends to their chat's machine, then marks them delivered", () => {
    const artifact = { id: "abc123abc123", title: "Mockup", submissions: [] };
    const at = "2026-12-14T15:11:54.000Z";
    recordSubmission(artifact, {
      at,
      by: "rigo",
      text: "- Home: Right",
      id: "x",
      target: { status: "queued", to: { threadId: "t1", title: "t", machine: "m" } },
    });
    const now = Date.parse(at) + 1000;
    expect(deliveryJobs(artifact, (id) => id === "t2", now, null)).toEqual([]);
    const [job] = deliveryJobs(artifact, (id) => id === "t1", now, null);
    expect(job).toMatchObject({ id: "fleet-wake:page-x", threadId: "t1", mode: "queue" });
    expect(job.text).toContain('rigo sent this from your page "Mockup"');
    expect(job.text).toContain("- Home: Right");
    expect(job.text).toContain("artifact.mjs read abc123abc123");
    expect(
      markDelivered(artifact, new Set(["fleet-wake:page-x"]), "2026-12-14T15:12:00.000Z"),
    ).toBe(true);
    expect(artifact.submissions[0].delivery).toMatchObject({
      status: "delivered",
      deliveredAt: "2026-12-14T15:12:00.000Z",
    });
    expect(hasQueued(artifact)).toBe(false);
    expect(deliveryJobs(artifact, () => true, now, null)).toEqual([]);
  });

  it("stops handing out a send after a day", () => {
    const artifact = { id: "a", title: "M", submissions: [] };
    recordSubmission(artifact, {
      at: "2026-12-14T00:00:00.000Z",
      by: "rigo",
      text: "t",
      id: "x",
      target: { status: "queued", to: { threadId: "t1" } },
    });
    expect(
      deliveryJobs(artifact, () => true, Date.parse("2026-12-15T00:00:01.000Z"), null),
    ).toEqual([]);
  });
});

describe("pageScreens", () => {
  it("counts the page's screens, not the example in the marks snippet's comment", () => {
    const marks = NodeFS.readFileSync(
      new URL("../skills/t3-artifacts/mockup-marks.html", import.meta.url),
      "utf8",
    );
    const screens = [1, 2, 3, 4]
      .map((n) => `<section data-screen="s${n}" data-title="Screen ${n}"></section>`)
      .join("");
    expect(pageScreens(`<body data-round="1">${screens}${marks}</body>`)).toBe(4);
  });
});
