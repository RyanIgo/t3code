// #93: the hub enforces who may do what (Rigo's table, 2026-12-10): one role x op table checked
// before each Work Items op, "only with Rigo's OK" as an Allow / Decline ask, proof for live and
// reverted, no carrying on past an unanswered risky-change wait, the auditor set by Rigo only.
import { describe, expect, it } from "vite-plus/test";

import { proposed } from "./fixtures/releases.mjs";
import { checkFlagProof, needsProof } from "./flagProof.mjs";
import { needsList } from "./needs.mjs";
import {
  checkOp,
  notesWriteError,
  roleOf,
  rulesOn,
  typedApprovalError,
  typedDeployError,
  typedWord,
} from "./whoMay.mjs";
import { auditCheck, changeItems, emptyItems } from "./workItems.mjs";

const DEV = "dev-thread-0001";
const HELPER = "helper-chat-0002";
const RELEASE = "release-helper-0003";
const AUDITOR = "auditor-chat-0004";
const at = (time) => `2026-12-10T${time}.000Z`;

/** A write as the hub applies it with the rules on: Rigo's by, else "agent", and the role. */
function run(state, body, time, role, actor = DEV) {
  return changeItems(state, body, {
    at: at(time),
    by: role === "rigo" ? "Rigo" : "agent",
    id: `x${time.replaceAll(":", "")}`,
    actor: role === "rigo" ? null : actor,
    owner: DEV,
    role,
  });
}
const step = (...args) => {
  const result = run(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};

/** Item #1 (ui) and #2 (plumbing). */
function twoItems() {
  let state = step(emptyItems(), { op: "create", title: "Header" }, "09:00:00", "dev");
  state = step(state, { op: "create", title: "Guard", kind: "plumbing" }, "09:00:01", "dev");
  return state;
}

describe("#93: who is who", () => {
  it("is Rigo only from his page, the auditor only as the hub's setting", () => {
    const state = {
      batches: [{ id: "b1", status: "approved", releaseHelper: { thread: RELEASE } }],
    };
    const base = { rigo: false, owner: DEV, state, auditor: AUDITOR };
    expect(roleOf({ ...base, rigo: true, actor: DEV })).toBe("rigo");
    expect(roleOf({ ...base, actor: null })).toBe("dev");
    expect(roleOf({ ...base, actor: DEV })).toBe("dev");
    expect(roleOf({ ...base, actor: HELPER })).toBe("helper");
    expect(roleOf({ ...base, actor: RELEASE })).toBe("release");
    expect(roleOf({ ...base, actor: AUDITOR })).toBe("auditor");
    // A chat that only calls itself auditor (no hub setting) is a helper.
    expect(roleOf({ ...base, auditor: null, actor: AUDITOR })).toBe("helper");
  });

  it("is on everywhere unless HUB_WHO_MAY=off", () => {
    expect(rulesOn({})).toBe(true);
    expect(rulesOn({ override: "on" })).toBe(true);
    expect(rulesOn({ override: "off" })).toBe(false);
  });
});

describe("#93: the table", () => {
  const cases = [
    // [role, body, item, expected: "go" | "ask" | "refused"]
    ["dev", { op: "status", status: "done" }, null, "refused"],
    ["dev", { op: "status", status: "done", outcome: "wontdo" }, null, "refused"],
    ["helper", { op: "status", status: "done" }, null, "refused"],
    ["dev", { op: "status", status: "agent" }, null, "go"],
    ["helper", { op: "status", status: "agent" }, null, "refused"],
    ["dev", { op: "remove" }, null, "ask"],
    ["helper", { op: "remove" }, null, "refused"],
    ["dev", { op: "mode", mode: "later" }, null, "ask"],
    ["dev", { op: "flag", flagged: false }, null, "ask"],
    ["helper", { op: "flag", flagged: false }, null, "refused"],
    ["helper", { op: "flag", flagged: true }, null, "go"],
    ["helper", { op: "flag", none: "schema change" }, null, "go"],
    ["dev", { op: "flag", stage: "me" }, null, "refused"],
    ["dev", { op: "create", title: "x", flagged: false }, null, "ask"],
    ["dev", { op: "release-approve", batch: 1 }, null, "refused"],
    ["release", { op: "release-approve", batch: 1 }, null, "refused"],
    ["helper", { op: "release-approve", batch: 1 }, null, "refused"],
    ["dev", { op: "deploy-request", urgency: "now" }, null, "refused"],
    ["dev", { op: "release-decline", batch: 1 }, null, "refused"],
    ["dev", { op: "release-override" }, null, "refused"],
    ["dev", { op: "result", outcome: "pass" }, null, "refused"],
    ["dev", { op: "block-answer", answer: "yes" }, null, "refused"],
    ["dev", { op: "chat-ask-answer", answer: "Allow" }, null, "refused"],
    ["helper", { op: "create", title: "x" }, null, "refused"],
    ["helper", { op: "deploy-start" }, null, "refused"],
    ["release", { op: "deploy-start" }, null, "go"],
    ["release", { op: "deploy-wait" }, null, "refused"],
    ["dev", { op: "comment", kind: "test" }, { kind: "ui" }, "go"],
    ["dev", { op: "comment", kind: "test" }, { kind: "plumbing" }, "refused"],
    ["helper", { op: "comment", kind: "test" }, { kind: "ui" }, "refused"],
    ["helper", { op: "comment", kind: "question", type: "question" }, null, "go"],
    ["helper", { op: "progress" }, null, "go"],
    ["auditor", { op: "comment", kind: "note" }, null, "refused"],
    ["rigo", { op: "status", status: "done" }, null, "go"],
    ["rigo", { op: "mode", mode: "later" }, null, "go"],
  ];
  it.each(cases)("%s %j → %s", (role, body, item, expected) => {
    const verdict = checkOp(role, body, { item });
    expect(verdict === null ? "go" : verdict.ask ? "ask" : "refused").toBe(expected);
  });

  it("marks live or reverted only with proof the hub checked", () => {
    const live = { op: "flag", live: "abc1234" };
    expect(checkOp("dev", live, {}).error).toMatch(/proof/);
    expect(checkOp("dev", live, { proof: { ok: true } })).toBeNull();
    expect(checkOp("dev", live, { proof: { error: "not in prod" } }).error).toMatch(/not in prod/);
    // The hub couldn't look (no repo, no token): Rigo is asked instead.
    expect(checkOp("dev", live, { proof: { error: "no repo", unchecked: true } }).ask).toMatch(
      /live/,
    );
    expect(checkOp("helper", { op: "flag", reverted: true }, { proof: { ok: true } }).error).toBe(
      checkOp("helper", { op: "remove" }).error.replace("remove", "flag"),
    );
    // Taking a mark back is the safe direction.
    expect(checkOp("dev", { op: "flag", live: null }, {})).toBeNull();
  });
});

describe("#93: changes the table refuses", () => {
  it("never lets an agent mark Done (a write without a sender is never Rigo)", () => {
    const state = twoItems();
    expect(run(state, { op: "status", item: 1, status: "done" }, "10:00:00", "dev").error).toMatch(
      /only Rigo marks/,
    );
    expect(run(state, { op: "status", item: 1, status: "done" }, "10:00:00", "rigo").error).toBe(
      undefined,
    );
  });

  it("asks Rigo before the dev thread deletes an item, and deletes it when he allows", () => {
    let state = twoItems();
    const asked = run(
      state,
      { op: "remove", item: 1, why: "It was filed twice." },
      "10:00:00",
      "dev",
    );
    expect(asked.pending.text).toBe("Allow? Delete #1 Header");
    state = asked.state;
    expect(state.items).toHaveLength(2);
    // It shows on his Needs you list with Allow / Decline.
    const need = needsList({ [DEV]: state }, new Map(), Date.parse(at("10:01:00"))).needs.find(
      (entry) => entry.chatAsk === asked.pending.id,
    );
    expect(need.options).toEqual(["Allow", "Decline"]);
    // The same ask again isn't filed twice.
    expect(
      run(state, { op: "remove", item: 1, why: "It was filed twice." }, "10:00:30", "dev").pending
        .id,
    ).toBe(asked.pending.id);
    state = step(
      state,
      { op: "chat-ask-answer", chatAsk: asked.pending.id, answer: "Allow" },
      "10:02:00",
      "rigo",
    );
    expect(state.items.map((item) => item.number)).toEqual([2]);
    expect(state.chatAsks.find((ask) => ask.id === asked.pending.id).answer).toBe("Allow");
  });

  it("drops the op when Rigo declines", () => {
    let state = twoItems();
    const asked = run(
      state,
      { op: "mode", mode: "later", why: "Nothing urgent is open." },
      "10:00:00",
      "dev",
    );
    state = step(
      asked.state,
      { op: "chat-ask-answer", chatAsk: asked.pending.id, answer: "Decline" },
      "10:02:00",
      "rigo",
    );
    expect(state.mode).not.toBe("later");
  });

  it("refuses a deploy step or done while Rigo's go-ahead on a risky change is unanswered", () => {
    let state = twoItems();
    state = step(state, { op: "status", item: 1, status: "done" }, "09:30:00", "rigo");
    state = proposed(state, [1], at("10:00:00"), { summary: "H" });
    state = step(state, { op: "release-approve", batch: 1 }, "10:01:00", "rigo");
    state = step(state, { op: "deploy-start", batch: 1 }, "10:02:00", "dev");
    state = step(state, { op: "deploy-wait", item: 1, text: "drops a column" }, "10:03:00", "dev");
    expect(run(state, { op: "deploy-step", text: "going on" }, "10:04:00", "dev").error).toMatch(
      /waits for Rigo's go-ahead/,
    );
    expect(run(state, { op: "deploy-done", text: "live" }, "10:04:00", "dev").error).toMatch(
      /waits for Rigo's go-ahead/,
    );
    // A no ends it: failing it stays open to the agent.
    expect(run(state, { op: "deploy-failed", text: "held" }, "10:04:00", "dev").error).toBe(
      undefined,
    );
    state = step(state, { op: "block-answer", item: 1, answer: "Go ahead" }, "10:05:00", "rigo");
    expect(run(state, { op: "deploy-step", text: "go-ahead given" }, "10:06:00", "dev").error).toBe(
      undefined,
    );
  });

  it("lets a helper ask Rigo directly (#74 changed)", () => {
    const state = twoItems();
    const asked = run(
      state,
      {
        op: "comment",
        item: 1,
        kind: "question",
        type: "question",
        text: "Which?",
        options: ["A: go with A", "B: go with B"],
        rec: "A",
        changes: "What happens next",
      },
      "10:00:00",
      "helper",
      HELPER,
    );
    expect(asked.comment.routed).toBeUndefined();
    const raised = run(
      state,
      {
        op: "block",
        type: "blocking",
        item: 1,
        kind: "question",
        text: "Which?",
        options: ["A: go with A", "B: go with B"],
        rec: "A",
        changes: "What happens next",
      },
      "10:00:00",
      "helper",
      HELPER,
    );
    expect(raised.state.items[0].blocked.routed).toBeUndefined();
  });

  it("makes a chat the auditor only when Rigo allows it", () => {
    const asked = run(emptyItems(), { op: "auditor-request" }, "10:00:00", "dev", DEV);
    expect(asked.auditor).toBeUndefined();
    expect(asked.pending.text).toBe("Allow? Make this chat the auditor");
    const allowed = run(
      asked.state,
      { op: "chat-ask-answer", chatAsk: asked.pending.id, answer: "Allow" },
      "10:01:00",
      "rigo",
    );
    expect(allowed.auditor).toBe(DEV);
  });
});

describe("#93: the auditor never confirms its own chat's check", () => {
  it("refuses a self-confirm, takes another chat's", () => {
    let state = twoItems();
    state = step(
      state,
      { op: "verify", item: 2, text: "ran it", result: "ok", build: "abc1234" },
      "10:00:00",
      "dev",
      DEV,
    );
    const body = { item: 2, outcome: "confirm", text: "re-ran it" };
    const ctx = { at: at("10:05:00"), id: "a1", rules: true };
    // The dev thread recorded the check; it can't also be the auditor that confirms it.
    expect(auditCheck(state, body, { ...ctx, auditor: DEV }).error).toMatch(/its own/);
    expect(auditCheck(state, body, { ...ctx, auditor: "other-auditor-9" }).error).toBe(undefined);
  });
});

describe("#93: the raw notes write", () => {
  it("never changes Work Items, records, hub settings or another chat's role", () => {
    const sender = HELPER;
    const change = (section, key, before, after) => [{ section, key, before, after }];
    expect(notesWriteError(change("workItems", DEV, {}, { items: [] }), { sender })).toMatch(
      /workItems/,
    );
    expect(notesWriteError(change("records", "app|developer", null, {}), { sender })).toMatch(
      /records/,
    );
    expect(notesWriteError(change("hubSettings", "auditor", null, {}), { sender })).toMatch(
      /hubSettings/,
    );
    expect(
      notesWriteError(change("work", HELPER, { role: "helper" }, { role: "auditor" }), { sender }),
    ).toMatch(/auditor/);
    expect(
      notesWriteError(change("work", DEV, { role: "developer" }, { role: "helper" }), { sender }),
    ).toMatch(/only its own role/);
    // Its own role, and the roster fields, are fine.
    expect(
      notesWriteError(change("work", HELPER, null, { role: "helper", parent: DEV }), { sender }),
    ).toBeNull();
    expect(
      notesWriteError(change("work", DEV, { role: "developer" }, { role: "developer", on: "x" }), {
        sender,
      }),
    ).toBeNull();
  });
});

describe("#93: proof for live and reverted", () => {
  const setup = {
    repo: "o/r",
    devBranch: "fleet/dev",
    prodBranch: "fleet/main",
    health: null,
  };
  const gh = (answers) => async (path) => answers[path] ?? null;

  it("needs proof only when marking, not when taking a mark back", () => {
    expect(needsProof({ op: "flag", live: "abc1234" })).toBe(true);
    expect(needsProof({ op: "flag", reverted: true })).toBe(true);
    expect(needsProof({ op: "flag", live: null })).toBe(false);
    expect(needsProof({ op: "flag", reverted: false })).toBe(false);
  });

  it("checks a live build is in the commit production runs", async () => {
    const answers = {
      "/repos/o/r/commits/fleet/main": { sha: "fff0000aaaa" },
      "/repos/o/r/compare/abc1234...fff0000aaaa": { status: "ahead" },
      "/repos/o/r/compare/bad1234...fff0000aaaa": { status: "diverged" },
    };
    expect(await checkFlagProof({ live: "abc1234" }, setup, { gh: gh(answers) })).toMatchObject({
      ok: true,
    });
    expect((await checkFlagProof({ live: "bad1234" }, setup, { gh: gh(answers) })).error).toMatch(
      /isn't in the commit production runs/,
    );
  });

  it("checks a revert is a revert on the dev branch", async () => {
    const answers = {
      "/repos/o/r/commits/aaa1111": { commit: { message: 'Revert "Guard"' } },
      "/repos/o/r/compare/aaa1111...fleet/dev": { status: "ahead" },
      "/repos/o/r/commits/bbb2222": { commit: { message: "Fix things" } },
    };
    const proof = (revert) =>
      checkFlagProof({ reverted: true, revert }, setup, { gh: gh(answers) });
    expect(await proof("aaa1111")).toEqual({ ok: true });
    expect((await proof("bbb2222")).error).toMatch(/isn't a revert/);
    expect((await proof(undefined)).error).toMatch(/Give the revert commit/);
  });

  it("says when it couldn't check, so Rigo is asked", async () => {
    const proof = await checkFlagProof({ live: "abc1234" }, { repo: null }, { gh: gh({}) });
    expect(proof.unchecked).toBe(true);
  });
});

describe("a typed press counts as Rigo's (#191)", () => {
  it.each([
    ["approved", "approve"],
    ["Approved.", "approve"],
    [" approve ", "approve"],
    ["I approve", "approve"],
    ["Yes, approved", "approve"],
    ["deploy", "deploy"],
    ["DEPLOY!", "deploy"],
    ["Yes, deploy it", "deploy"],
  ])("reads %j as %s", (text, word) => expect(typedWord(text)).toBe(word));
  it.each([
    "",
    "not approved",
    "approved?",
    '"approved"',
    "> approved",
    "`approved`",
    "don't approve",
    "don’t deploy",
    "approved, but wait",
    "approved\nnot really",
    "Rigo: approved",
    "ok",
    "yes",
    "deploy?",
    "should we deploy?",
    "do not deploy",
    "deploy it tomorrow",
    "deployed",
    "approve and deploy",
    "[From page: x] approved",
  ])("never reads %j as one", (text) => expect(typedWord(text)).toBeNull());

  it("approves only the one approval he could have read, with no release beside it", () => {
    const good = {
      late: null,
      listed: true,
      approvals: 1,
      releases: 0,
      filedAt: at("09:00:00"),
      typedAt: at("09:01:00"),
      choice: "Approve",
    };
    expect(typedApprovalError(good)).toBeNull();
    for (const bad of [
      { approvals: 0 },
      { listed: false },
      { late: "too late" },
      { approvals: 2 },
      { releases: 1 },
      { typedAt: at("08:59:00") },
      { typedAt: good.filedAt },
      { typedAt: null },
      { choice: null },
    ])
      expect(typedApprovalError({ ...good, ...bad })).toBeTruthy();
  });

  it("deploys only the one release he could have read", () => {
    const good = {
      releases: 1,
      holds: 0,
      hidden: false,
      setAt: at("09:00:00"),
      typedAt: at("09:01:00"),
    };
    expect(typedDeployError(good)).toBeNull();
    for (const bad of [
      { releases: 0 },
      { late: "too late" },
      { releases: 2 },
      { holds: 1 },
      { hidden: true },
      { setAt: null },
      { typedAt: at("08:59:00") },
      { typedAt: good.setAt },
    ])
      expect(typedDeployError({ ...good, ...bad })).toBeTruthy();
  });

  it("is no op any chat can send", () => {
    for (const op of ["typed-press", "block-answer", "chat-ask-answer", "deploy-request"]) {
      const result = run(twoItems(), { op, item: "#1", answer: "Approve" }, "09:02:00", "dev");
      expect(result.error).toBeTruthy();
    }
  });
});
