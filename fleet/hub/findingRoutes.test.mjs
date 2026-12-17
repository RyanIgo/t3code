import { describe, expect, it } from "vite-plus/test";

import { auditContext, auditorStamp, closeFinding, fileFinding } from "./accountability.mjs";
import {
  findingsDue,
  findingsOf,
  planFindings,
  recheckFinding,
  replyFinding,
  stillOpen,
} from "./findingRoutes.mjs";

const AUDITOR = "thread:auditor-chat-1";
const DEV = "thread:dev-thread-0001";
const OTHER = "thread:other-dev-0002";
const HELPER = "thread:helper-chat-03";
const NOW = Date.parse("2026-12-17T10:00:00.000Z");
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();

const docWith = () => ({
  work: {
    [AUDITOR]: { role: "auditor" },
    [DEV]: { role: "developer", app: "Hub" },
    [OTHER]: { role: "frontend", app: "Hub" },
  },
});
const places = (nowMs, more = {}) => ({
  presence: new Map(
    (more.live ?? [DEV, OTHER, HELPER, AUDITOR]).map((id) => [
      id,
      { seenAt: iso(nowMs), archived: (more.archived ?? []).includes(id) },
    ]),
  ),
  settled: true,
  nowMs,
  apps: new Map([["t3code", "Hub"]]),
  appOf: (id) => (id === OTHER || id === DEV ? "Hub" : null),
  developerOf: (_doc, app) => (app === "Hub" ? DEV : null),
  parentOf: (id) => (id === HELPER ? OTHER : null),
  canWake: () => true,
  ...more,
});
let n = 0;
const file = (doc, body = {}, at = NOW) => {
  n += 1;
  return fileFinding(
    doc,
    {
      severity: "false-claim",
      claim: `Said #${n} is live`,
      evidence: "whoami says an older build",
      origin: "t3code#12",
      chat: OTHER,
      ...body,
    },
    { at: iso(at), id: `f${n}`, stamp: auditorStamp(AUDITOR, { environment: "live" }) },
  ).finding;
};
const run = (doc, nowMs = NOW, more = {}) => planFindings(doc, places(nowMs, more), iso(nowMs));
const wakesOf = (doc, chat) => doc.workItems?.[chat]?.phoneWakes ?? [];

describe("a finding goes to the chat it is about", () => {
  it("is sent once, also from a copy of the saved notes (a hub restart)", () => {
    const doc = docWith();
    const finding = file(doc);
    run(doc);
    expect(wakesOf(doc, OTHER)).toHaveLength(1);
    expect(wakesOf(doc, OTHER)[0]).toMatchObject({ mode: "queue" });
    expect(wakesOf(doc, OTHER)[0].text).toContain(finding.id);
    expect(findingsOf(doc, OTHER)).toMatchObject([{ id: finding.id, state: "with-agent" }]);
    expect(findingsOf(doc, DEV)).toEqual([]);
    const restarted = JSON.parse(JSON.stringify(doc));
    expect(findingsDue(restarted, places(NOW + 5_000))).toEqual({ routes: [], wakes: [] });
  });

  it("sends the ones already open together, in one message", () => {
    const doc = docWith();
    file(doc);
    file(doc, { severity: "contract-break" });
    run(doc);
    expect(wakesOf(doc, OTHER)).toHaveLength(1);
    expect(wakesOf(doc, OTHER)[0].text).toContain("2 findings");
  });

  it("shows a lesser one without waking the agent, until a day has gone by", () => {
    const doc = docWith();
    const finding = file(doc, { severity: "drift" });
    run(doc);
    expect(wakesOf(doc, OTHER)).toEqual([]);
    expect(findingsOf(doc, OTHER)).toHaveLength(1);
    run(doc, NOW + 23 * HOUR);
    expect(wakesOf(doc, OTHER)).toEqual([]);
    run(doc, NOW + 25 * HOUR);
    expect(wakesOf(doc, OTHER)[0].text).toContain(finding.id);
  });

  it("goes to the repo's developer when the chat is gone, or none is named", () => {
    const doc = docWith();
    const gone = file(doc);
    const unnamed = file(doc, { chat: undefined });
    const helper = file(doc, { chat: HELPER, origin: "elsewhere" });
    run(doc, NOW, { archived: [OTHER, HELPER] });
    expect(findingsOf(doc, DEV).map((f) => [f.id, f.why])).toEqual(
      expect.arrayContaining([
        [gone.id, "chat-gone"],
        [unnamed.id, "no-chat"],
        [helper.id, "chat-gone"],
      ]),
    );
    expect(wakesOf(doc, OTHER)).toEqual([]);
  });

  it("follows on when the chat that had it is archived later", () => {
    const doc = docWith();
    const finding = file(doc);
    run(doc);
    run(doc, NOW + HOUR, { archived: [OTHER] });
    expect(findingsOf(doc, DEV).map((f) => f.id)).toEqual([finding.id]);
    expect(wakesOf(doc, DEV)).toHaveLength(1);
  });

  it("waits, right after a hub start, for chats not heard from yet", () => {
    const doc = docWith();
    file(doc);
    run(doc);
    const early = { live: [DEV], settled: false };
    expect(findingsDue(doc, places(NOW + 5_000, early)).routes).toEqual([]);
    const fresh = docWith();
    file(fresh);
    expect(findingsDue(fresh, places(NOW, early)).routes).toEqual([]);
  });

  it("says so when no agent can be found, once, and sends it when one appears", () => {
    const doc = docWith();
    const finding = file(doc, { chat: undefined, origin: "unknown-repo#3" });
    run(doc);
    expect(finding.routed).toBeUndefined();
    expect(stillOpen(doc)).toMatchObject([{ id: finding.id, state: "no-agent", chat: null }]);
    expect(findingsDue(doc, places(NOW + 5_000)).routes).toEqual([]);
    run(doc, NOW + HOUR, { developerOf: () => DEV });
    expect(findingsOf(doc, DEV)).toHaveLength(1);
  });

  it("puts it on the chat but plans no message while its machine doesn't collect them", () => {
    const doc = docWith();
    file(doc);
    run(doc, NOW, { canWake: () => false });
    expect(findingsOf(doc, OTHER)).toHaveLength(1);
    expect(doc.workItems).toBeUndefined();
    run(doc, NOW + HOUR);
    expect(wakesOf(doc, OTHER)).toHaveLength(1);
  });
});

describe("the daily reminder", () => {
  it("comes at most once a day per chat, and stops once the agent answered", () => {
    const doc = docWith();
    const first = file(doc);
    run(doc);
    file(doc, { severity: "note" }, NOW + 2 * HOUR);
    run(doc, NOW + 2 * HOUR);
    doc.workItems[OTHER].phoneWakes = [];
    for (let hour = 3; hour < 72; hour += 1) run(doc, NOW + hour * HOUR);
    // Uncollected reminders expire after a day; the marks on the findings count them all.
    const marks = new Set(doc.accountability.findings.map((f) => f.remindedAt));
    expect(marks.size).toBeLessThanOrEqual(2);
    doc.workItems[OTHER].phoneWakes = [];
    for (const finding of doc.accountability.findings)
      replyFinding(
        doc,
        { finding: finding.id, outcome: "disputed", text: "It is live" },
        { at: iso(NOW + 73 * HOUR), chat: OTHER },
      );
    run(doc, NOW + 200 * HOUR);
    expect(wakesOf(doc, OTHER)).toEqual([]);
    expect(first.reply.outcome).toBe("disputed");
  });

  it("counts two reminders over two days", () => {
    const doc = docWith();
    file(doc);
    run(doc);
    let reminders = 0;
    for (let hour = 1; hour <= 49; hour += 1) {
      if (doc.workItems[OTHER].phoneWakes.length > 0) doc.workItems[OTHER].phoneWakes = [];
      run(doc, NOW + hour * HOUR);
      reminders += doc.workItems[OTHER].phoneWakes.length;
    }
    expect(reminders).toBe(2);
  });

  it("waits behind a message still on its way", () => {
    const doc = docWith();
    file(doc, { severity: "note" });
    run(doc);
    const later = NOW + 25 * HOUR;
    doc.workItems = { [OTHER]: { items: [], phoneWakes: [{ id: "x", at: iso(later) }] } };
    run(doc, later);
    expect(wakesOf(doc, OTHER)).toHaveLength(1);
  });
});

describe("answering and closing", () => {
  const sent = () => {
    const doc = docWith();
    const finding = file(doc);
    run(doc);
    return { doc, finding };
  };
  const fixed = { outcome: "fixed", text: "Posted the card", evidence: "items show → card c1" };

  it("takes the answer only from the chat that has it, with evidence for a fix", () => {
    const { doc, finding } = sent();
    const body = { finding: finding.id, ...fixed };
    expect(replyFinding(doc, body, { at: "a", chat: DEV }).error).toMatch(/Only the chat/);
    expect(replyFinding(doc, { ...body, evidence: "" }, { at: "a", chat: OTHER }).error).toMatch(
      /evidence/,
    );
    expect(replyFinding(doc, body, { at: "a", chat: OTHER }).finding.status).toBe("open");
    const context = auditContext(doc, { nowMs: NOW });
    expect(context.findingsToRecheck).toMatchObject([{ id: finding.id, answer: fixed }]);
  });

  it("never lets a chat close a finding about itself, even the auditor's own", () => {
    const { doc, finding } = sent();
    const verdict = { finding: finding.id, outcome: "resolved", text: "fine" };
    expect(recheckFinding(doc, verdict, { at: "a", auditor: OTHER }).error).toMatch(/itself/);
    expect(recheckFinding(doc, verdict, { at: "a", auditor: null }).error).toMatch(/itself/);
    expect(finding.status).toBe("open");
  });

  it("closes on the auditor's re-check, and reopens it when it is found again", () => {
    const { doc, finding } = sent();
    replyFinding(doc, { finding: finding.id, ...fixed }, { at: iso(NOW), chat: OTHER });
    recheckFinding(
      doc,
      { finding: finding.id, outcome: "resolved", text: "The card opens" },
      { at: iso(NOW + HOUR), auditor: AUDITOR },
    );
    expect(finding).toMatchObject({ status: "resolved", closedBy: "auditor" });
    expect(stillOpen(doc)).toEqual([]);
    const again = file(doc, { claim: finding.claim }, NOW + 2 * HOUR);
    expect(again.id).toBe(finding.id);
    expect(again).toMatchObject({ status: "open", sentBack: { text: expect.any(String) } });
    doc.workItems[OTHER].phoneWakes = [];
    run(doc, NOW + 2 * HOUR);
    expect(wakesOf(doc, OTHER)).toHaveLength(1);
  });

  it("keeps one Rigo closed closed", () => {
    const { doc, finding } = sent();
    closeFinding(doc, { finding: finding.id, outcome: "resolved" }, { at: "z", rigo: true });
    expect(file(doc, { claim: finding.claim }).status).toBe("resolved");
  });

  it("goes back to the agent with why, and tells it once more", () => {
    const { doc, finding } = sent();
    const back = { finding: finding.id, outcome: "back", text: "The card still 404s" };
    const by = { at: iso(NOW + HOUR), auditor: AUDITOR };
    expect(recheckFinding(doc, back, by).error).toMatch(/hasn't answered/);
    replyFinding(doc, { finding: finding.id, ...fixed }, { at: iso(NOW), chat: OTHER });
    recheckFinding(doc, back, by);
    doc.workItems[OTHER].phoneWakes = [];
    run(doc, NOW + HOUR + 5_000);
    run(doc, NOW + HOUR + 10_000);
    expect(wakesOf(doc, OTHER)).toHaveLength(1);
    expect(wakesOf(doc, OTHER)[0].text).toContain("The card still 404s");
    expect(findingsOf(doc, OTHER)[0].state).toBe("sent-back");
  });
});
