import { describe, expect, it } from "vite-plus/test";

import {
  auditContext,
  auditorStamp,
  closeFinding,
  fileFinding,
  findingsSummary,
  stuckWithAgents,
  MAX_FINDINGS,
} from "./accountability.mjs";
import { actorKind, stampFilter } from "./activity.mjs";

const AUDITOR = "thread:auditor-chat-1";
const DEV = "mcp:launch:dev-thread-1";
const stamp = auditorStamp(AUDITOR, { environment: "live", build: "abc1234" });

function auditorDoc() {
  return { work: { [AUDITOR]: { role: "auditor" }, [DEV]: { role: "frontend", app: "Hub" } } };
}

let n = 0;
function file(doc, body, s = stamp) {
  n += 1;
  return fileFinding(
    doc,
    {
      severity: "false-claim",
      claim: "Said #12 is live; production runs an older build",
      evidence: "GET /fleet/whoami → build 1111111; merge 2222222",
      origin: "t3code#12",
      chat: DEV,
      ...body,
    },
    { at: `2026-12-10T10:${String(n).padStart(2, "0")}:00Z`, id: `f${n}`, stamp: s },
  );
}

describe("fileFinding", () => {
  it("stamps the auditor as the actor, never Rigo or the audited chat", () => {
    const doc = auditorDoc();
    const { finding } = file(doc, {});
    expect(finding.stamp).toEqual({
      actor: "auditor",
      chat: AUDITOR,
      environment: "live",
      build: "abc1234",
    });
    expect(finding.status).toBe("open");
    expect(actorKind({ stamp: finding.stamp }, DEV)).toBe("auditor");
    expect(stampFilter(finding.stamp)).toBeNull();
  });

  it("refuses a chat that isn't recorded as the auditor", () => {
    const doc = auditorDoc();
    const dev = auditorStamp(DEV, { environment: "live" });
    expect(file(doc, {}, dev).error).toMatch(/Only the auditor/);
    expect(file(doc, {}, auditorStamp(null, { environment: "live" })).error).toMatch(
      /Only the auditor/,
    );
  });

  it("needs a known severity, a claim, evidence and an origin", () => {
    const doc = auditorDoc();
    expect(file(doc, { severity: "bad" }).error).toMatch(/severity/);
    expect(file(doc, { claim: " " }).error).toMatch(/one line/);
    expect(file(doc, { evidence: "" }).error).toMatch(/evidence/);
    expect(file(doc, { origin: "" }).error).toMatch(/origin/);
    expect(file(doc, { chat: "no spaces allowed here" }).error).toMatch(/thread id/);
  });

  it("dedupes by origin and claim: counts the repeat and keeps the newer evidence", () => {
    const doc = auditorDoc();
    const first = file(doc, {}).finding;
    const again = file(doc, {
      claim: "said #12 is LIVE; production runs an older build.",
      evidence: "newer",
    });
    expect(again.repeated).toBe(true);
    expect(again.finding.id).toBe(first.id);
    expect(again.finding.seen).toBe(2);
    expect(again.finding.evidence).toBe("newer");
    expect(doc.accountability.findings).toHaveLength(1);
    // Same claim, another origin: a separate finding.
    expect(file(doc, { origin: "t3code#13" }).repeated).toBe(false);
    expect(doc.accountability.findings).toHaveLength(2);
  });

  it("keeps a closed finding closed when it is filed again", () => {
    const doc = auditorDoc();
    const { finding } = file(doc, {});
    closeFinding(doc, { finding: finding.id, outcome: "wrong" }, { at: "x", rigo: true });
    const again = file(doc, { evidence: "other" });
    expect(again.repeated).toBe(true);
    expect(again.finding.status).toBe("wrong");
    expect(again.finding.evidence).not.toBe("other");
  });

  it("keeps the newest findings, dropping closed ones first", () => {
    const doc = auditorDoc();
    for (let i = 0; i < MAX_FINDINGS + 5; i += 1) file(doc, { origin: `t3code#${i}` });
    expect(doc.accountability.findings).toHaveLength(MAX_FINDINGS);
    expect(doc.accountability.findings.at(-1).origin).toBe(`t3code#${MAX_FINDINGS + 4}`);
  });
});

describe("closing a finding", () => {
  it("only Rigo closes a finding, as resolved or wrong", () => {
    const doc = auditorDoc();
    const { finding } = file(doc, {});
    expect(
      closeFinding(doc, { finding: finding.id, outcome: "resolved" }, { rigo: false }).error,
    ).toMatch(/Only Rigo/);
    expect(
      closeFinding(doc, { finding: finding.id, outcome: "maybe" }, { rigo: true }).error,
    ).toMatch(/resolved or wrong/);
    expect(closeFinding(doc, { finding: "nope", outcome: "wrong" }, { rigo: true }).error).toMatch(
      /No finding/,
    );
    const closed = closeFinding(
      doc,
      { finding: finding.id, outcome: "wrong", note: "it was the preview" },
      { at: "z", rigo: true },
    );
    expect(closed.finding).toMatchObject({ status: "wrong", note: "it was the preview" });
  });
});

describe("findingsSummary", () => {
  it("counts by chat, rule and severity since a time", () => {
    const doc = auditorDoc();
    file(doc, { rule: "live claims" });
    file(doc, { origin: "t3code#2", rule: "live claims" });
    file(doc, { origin: "t3code#3", severity: "drift", chat: undefined, rule: "skill drift" });
    const summary = findingsSummary(doc, null, new Map([[DEV, { title: "Hub dev" }]]));
    expect(summary.total).toBe(3);
    expect(summary.byRule[0]).toEqual({ key: "live claims", count: 2 });
    expect(summary.byChat).toContainEqual({ key: DEV, count: 2, title: "Hub dev" });
    expect(summary.byChat).toContainEqual({ key: "(no chat)", count: 1, title: null });
    expect(findingsSummary(doc, "2099-01-01T00:00:00Z").total).toBe(0);
  });
});

describe("auditContext", () => {
  it("bundles each chat's changes since a time, defaulting to the last run", () => {
    const doc = {
      ...auditorDoc(),
      accountability: { findings: [], lastRunAt: "2026-12-10T09:00:00Z" },
      workItems: {
        [DEV]: {
          app: "Hub",
          items: [
            {
              number: 1,
              title: "Old",
              status: "done",
              comments: [{ id: "a", kind: "note", at: "2026-12-10T08:00:00Z", text: "old" }],
            },
            {
              number: 2,
              title: "New",
              status: "test",
              progress: { stage: "merged", text: "abc", at: "2026-12-10T09:30:00Z" },
              comments: [
                { id: "b", kind: "note", at: "2026-12-10T09:30:00Z", text: "live", images: [] },
              ],
            },
          ],
          activity: [{ at: "2026-12-10T09:31:00Z", op: "progress", what: "merged abc" }],
          batches: [{ id: "b1", status: "approved", proposedAt: "2026-12-10T08:00:00Z" }],
          deploys: [{ id: "d1", status: "done", requestedAt: "2026-12-10T09:40:00Z" }],
        },
      },
    };
    const context = auditContext(doc, { nowMs: Date.parse("2026-12-10T10:00:00Z"), roles: {} });
    expect(context.since).toBe("2026-12-10T09:00:00.000Z");
    expect(context.chats).toHaveLength(1);
    const [chat] = context.chats;
    expect(chat.items.map((item) => item.number)).toEqual([2]);
    expect(chat.items[0].comments[0]).not.toHaveProperty("images");
    expect(chat.batches).toEqual([]);
    expect(chat.deploys).toHaveLength(1);
    const all = auditContext(doc, { since: "2026-12-10T00:00:00Z", nowMs: 0 });
    expect(all.chats[0].items).toHaveLength(2);
    expect(all.chats[0].batches).toHaveLength(1);
    expect(context.bypasses).toEqual([]);
  });

  it("#130: lists Rigo's Feedback replies in the window for the agent that built the item", () => {
    const doc = {
      ...auditorDoc(),
      accountability: { findings: [], lastRunAt: "2026-12-10T09:00:00Z" },
      workItems: {
        [DEV]: {
          items: [
            {
              number: 3,
              title: "Totals",
              status: "test",
              helper: { thread: "helper-chat" },
              comments: [
                {
                  id: "a",
                  kind: "note",
                  reply: "feedback",
                  at: "2026-12-10T08:00:00Z",
                  text: "old",
                },
                {
                  id: "b",
                  kind: "note",
                  reply: "feedback",
                  at: "2026-12-10T09:30:00Z",
                  text: "show totals",
                },
                { id: "c", kind: "note", reply: "other", at: "2026-12-10T09:31:00Z", text: "fyi" },
                { id: "d", kind: "note", at: "2026-12-10T09:32:00Z", text: "untyped" },
              ],
            },
          ],
        },
      },
    };
    const context = auditContext(doc, { nowMs: Date.parse("2026-12-10T10:00:00Z"), roles: {} });
    expect(context.feedback).toEqual([
      {
        threadId: DEV,
        item: 3,
        title: "Totals",
        at: "2026-12-10T09:30:00Z",
        text: "show totals",
        agent: "helper-chat",
      },
    ]);
  });

  it("#89: lists Rigo's Deploy anyway presses as information, never a break", () => {
    const doc = {
      ...auditorDoc(),
      accountability: { findings: [], lastRunAt: "2026-12-10T09:00:00Z" },
      workItems: {
        [DEV]: {
          items: [],
          batches: [
            {
              id: "b2",
              number: 2,
              status: "approved",
              proposedAt: "2026-12-10T09:10:00Z",
              decidedAt: "2026-12-10T09:20:00Z",
              bypass: {
                at: "2026-12-10T09:20:00Z",
                by: "rigo",
                reason: "demo at 3",
                unpassed: [4, 5],
                carried: [5],
              },
            },
          ],
        },
      },
    };
    const context = auditContext(doc, { nowMs: Date.parse("2026-12-10T10:00:00Z"), roles: {} });
    expect(context.bypasses).toEqual([
      {
        threadId: DEV,
        batch: 2,
        at: "2026-12-10T09:20:00Z",
        reason: "demo at 3",
        unpassed: [4, 5],
        carried: [5],
      },
    ]);
    expect(context.bypassNote).toMatch(/information, never .*contract break/);
  });
});

describe("stuck with an agent goes to the auditor (#217)", () => {
  it("lists an item quiet at Test and one held on Rigo with nothing asked", () => {
    const now = Date.parse("2026-12-26T12:00:00.000Z");
    const doc = {
      workItems: {
        t1: {
          items: [
            {
              id: "a",
              number: 3,
              title: "Retry failed loads",
              status: "test",
              comments: [],
              updatedAt: "2026-12-26T06:00:00.000Z",
            },
            {
              id: "b",
              number: 4,
              title: "Milestone M4",
              status: "waiting",
              comments: [],
              hold: {
                by: "agent",
                at: "2026-12-26T07:00:00.000Z",
                reason: "Rigo's approval of charter #8",
              },
            },
            { id: "c", number: 5, title: "Fresh", status: "agent", comments: [] },
          ],
        },
      },
    };
    const rows = stuckWithAgents(doc, now, new Map([["t1", { title: "Warehouse: sync" }]]));
    expect(rows).toEqual([
      expect.objectContaining({
        item: 3,
        chat: "Warehouse: sync",
        state: "at Test, nothing for Rigo",
      }),
      expect.objectContaining({ item: 4, state: "Waiting on Rigo, nothing asked" }),
    ]);
    expect(auditContext(doc, { nowMs: now, stuck: true }).stuckWithAgents).toHaveLength(2);
    expect(auditContext(doc, { nowMs: now }).stuckWithAgents).toBeUndefined();
  });
});
