// #91: plumbing items pass by the dev thread's agent check plus the auditor's confirmation; ui
// items keep Rigo's test card. Legacy items with no flag read as made before flags existed.
import { describe, expect, it } from "vite-plus/test";

import { auditContext, auditTarget, awaitingAuditList } from "./accountability.mjs";
import { activityEntry, recordActivity } from "./activity.mjs";
import { deployGate, itemPassed } from "./releaseBatches.mjs";
import { auditCheck, changeItems, emptyItems, flagOffReason, itemsView } from "./workItems.mjs";

const DEV = "dev-thread-1";
const HELPER = "helper-chat-9";
const AUDITOR = "auditor-chat-5";
const at = (time) => `2026-12-10T${time}.000Z`;
const run = (state, body, time, by = "agent", actor = DEV) =>
  changeItems(state, body, { at: at(time), by, id: `x${time}`, actor, owner: DEV });
const step = (...args) => {
  const result = run(...args);
  if (result.error) throw new Error(result.error);
  return result.state;
};
const audit = (state, body, time, auditor = AUDITOR) =>
  auditCheck(state, body, { at: at(time), id: `a${time}`, auditor });
const verifyBody = {
  op: "verify",
  item: 1,
  text: "guard refuses a push without a batch",
  result: "$ npx vp test run fleet → 650 passed",
  build: "abc1234",
};

/** #1 plumbing with an agent check recorded by the dev thread. */
function checked() {
  let state = emptyItems();
  state = step(state, { op: "create", title: "Guard wakes" }, "09:00:00", "Rigo");
  state = step(state, { op: "kind", item: 1, kind: "plumbing" }, "09:01:00");
  return step(state, verifyBody, "09:02:00");
}

describe("#91: an item's kind", () => {
  it("defaults to ui; the dev thread sets plumbing; a helper can't", () => {
    let state = step(emptyItems(), { op: "create", title: "A" }, "09:00:00", "Rigo");
    expect(itemsView(state).items[0].kind).toBe("ui");
    // An item from before #91 has no kind at all: it reads ui.
    delete state.items[0].kind;
    expect(itemsView(state).items[0].kind).toBe("ui");
    expect(
      run(state, { op: "kind", item: 1, kind: "plumbing" }, "09:01:00", "agent", HELPER).error,
    ).toMatch(/dev thread sets/);
    expect(run(state, { op: "kind", item: 1, kind: "wiring" }, "09:01:00").error).toMatch(
      /kind is/,
    );
    state = step(state, { op: "kind", item: 1, kind: "plumbing" }, "09:01:00");
    expect(itemsView(state).items[0].kind).toBe("plumbing");
  });
});

describe("#91: items verify", () => {
  it("is refused on a ui item, from a helper, and from Rigo", () => {
    let state = step(emptyItems(), { op: "create", title: "A" }, "09:00:00", "Rigo");
    expect(run(state, verifyBody, "09:01:00").error).toMatch(/ui item/);
    state = step(state, { op: "kind", item: 1, kind: "plumbing" }, "09:01:00");
    expect(run(state, verifyBody, "09:02:00", "agent", HELPER).error).toMatch(/helper never/);
    expect(run(state, verifyBody, "09:02:00", "Rigo").error).toMatch(/dev thread records/);
  });

  it("needs what was checked, the command and output, and a build sha", () => {
    let state = step(emptyItems(), { op: "create", title: "A" }, "09:00:00", "Rigo");
    state = step(state, { op: "kind", item: 1, kind: "plumbing" }, "09:01:00");
    expect(run(state, { ...verifyBody, result: "" }, "09:02:00").error).toMatch(/--result/);
    expect(run(state, { ...verifyBody, build: "main" }, "09:02:00").error).toMatch(/--build/);
    expect(run(state, { ...verifyBody, text: "" }, "09:02:00").error).toMatch(/what was checked/);
  });

  it("moves the item to checked, awaiting audit, with the check in its History", () => {
    const view = itemsView(checked()).items[0];
    expect(view.summary.audit).toBe("awaiting");
    expect(view.status).toBe("agent");
    expect(view.check).toMatchObject({ build: "abc1234", audit: null });
    expect(view.comments.at(-1).text).toMatch(/^Agent check at abc1234: guard refuses/);
    // Not on Rigo's plate: no card for him.
    expect(view.summary.needsYou).toBe(false);
  });
});

describe("#91: the auditor confirms or disputes", () => {
  it("confirm passes the item: done, stamped auditor-confirmed, check and confirmation in History", () => {
    const result = audit(
      checked(),
      { item: 1, outcome: "confirm", text: "re-ran the guard test on fleet/dev" },
      "09:30:00",
    );
    expect(result.error).toBeUndefined();
    const item = result.state.items[0];
    expect(item.status).toBe("done");
    expect(item.passed).toMatchObject({ by: "auditor-confirmed", build: "abc1234" });
    expect(itemsView(result.state).items[0].summary.audit).toBe("confirmed");
    const history = item.comments.map((c) => c.text).join("\n");
    expect(history).toContain("Agent check at abc1234");
    expect(history).toContain(
      "Auditor confirmed (passed, auditor-confirmed): re-ran the guard test",
    );
    expect(itemPassed(item)).toBe(true);
  });

  it("a release batch takes an auditor-confirmed item as passed: Deploy needs no bypass", () => {
    let state = audit(checked(), { item: 1, outcome: "confirm", text: "ok" }, "09:30:00").state;
    state = step(state, { op: "release-propose", items: [1], summary: "Guard" }, "10:00:00");
    expect(deployGate(state).unpassed).toEqual([]);
    // Awaiting audit isn't passed: the batch would hold it.
    let waiting = step(
      checked(),
      { op: "release-propose", items: [1], summary: "Guard" },
      "10:00:00",
    );
    expect(deployGate(waiting).unpassed).toEqual([1]);
  });

  it("confirm tells the dev thread once that the item passed (#177)", () => {
    const result = audit(checked(), { item: 1, outcome: "confirm", text: "ok" }, "09:30:00");
    const wakes = (result.state.phoneWakes ?? []).filter((w) => w.kind === "audit-confirmed");
    expect(wakes).toHaveLength(1);
    expect(wakes[0].text).toContain("confirmed the agent check on #1");
  });

  it("dispute sends it back to the dev thread with the reason, as a wake", () => {
    const result = audit(
      checked(),
      { item: 1, outcome: "dispute", text: "abc1234 isn't on fleet/dev" },
      "09:30:00",
    );
    const item = result.state.items[0];
    expect(item.status).toBe("agent");
    expect(itemsView(result.state).items[0].summary.audit).toBe("disputed");
    const wake = result.state.phoneWakes.at(-1);
    expect(wake.kind).toBe("audit-dispute");
    expect(wake.text).toContain("abc1234 isn't on fleet/dev");
    expect(wake.text).toContain("items verify 1");
    expect(itemPassed(item)).toBe(false);
    // A new check after the fix waits on the auditor again.
    const again = step(result.state, { ...verifyBody, build: "def5678" }, "09:40:00");
    expect(itemsView(again).items[0].summary.audit).toBe("awaiting");
  });

  it("only the auditor, only on a check awaiting audit, with a reason", () => {
    expect(
      audit(checked(), { item: 1, outcome: "confirm", text: "x" }, "09:30:00", null).error,
    ).toMatch(/Only the auditor/);
    expect(audit(checked(), { item: 1, outcome: "confirm", text: "" }, "09:30:00").error).toMatch(
      /re-checked/,
    );
    expect(audit(checked(), { item: 1, outcome: "approve", text: "x" }, "09:30:00").error).toMatch(
      /confirm or dispute/,
    );
    const done = audit(checked(), { item: 1, outcome: "confirm", text: "x" }, "09:30:00").state;
    expect(audit(done, { item: 1, outcome: "dispute", text: "x" }, "09:31:00").error).toMatch(
      /no agent check awaiting/,
    );
  });

  it("Rigo can still reopen a confirmed item by commenting on it (#83)", () => {
    let state = audit(checked(), { item: 1, outcome: "confirm", text: "ok" }, "09:30:00").state;
    state = step(
      state,
      { op: "comment", item: 1, kind: "note", text: "still wakes twice" },
      "10:00:00",
      "Rigo",
    );
    expect(state.items[0].status).toBe("agent");
    expect(itemsView(state).items[0].summary.audit).toBe("reopened");
    expect(itemPassed(state.items[0])).toBe(false);
  });

  it("the auditor's write is logged as the auditor's", () => {
    const result = audit(checked(), { item: 1, outcome: "confirm", text: "ok" }, "09:30:00");
    recordActivity(
      result.state,
      activityEntry({ op: "audit-confirm", text: "ok" }, result, {
        at: at("09:30:00"),
        by: "agent",
        actor: AUDITOR,
        stamp: { actor: "auditor", chat: AUDITOR, environment: "live", build: null },
      }),
    );
    expect(result.state.activity.at(-1).what).toBe("auditor confirmed the agent check: ok");
  });
});

describe("#91: the audit context bundle", () => {
  it("lists every item awaiting audit, with the commands, and finds the chat by number", () => {
    const doc = { workItems: { [DEV]: { ...checked(), app: "Dev platform" } } };
    const list = awaitingAuditList(doc);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ threadId: DEV, number: 1, check: { build: "abc1234" } });
    expect(list[0].confirm).toContain(`audit confirm 1`);
    expect(auditContext(doc, { nowMs: Date.parse(at("10:00:00")) }).awaitingAudit).toHaveLength(1);
    expect(auditTarget(doc, { number: 1 })).toEqual({ threadId: DEV });
    expect(auditTarget(doc, { number: 2 }).error).toMatch(/--chat/);
    const two = { workItems: { [DEV]: checked(), "dev-thread-2": checked() } };
    expect(auditTarget(two, { number: 1 }).error).toMatch(/2 chats/);
    expect(auditTarget(two, { chat: "dev-thread-2", number: 1 })).toEqual({
      threadId: "dev-thread-2",
    });
  });
});

describe("#91: legacy items have no flag; that isn't Rigo switching it off", () => {
  it("says legacy when no flag change by Rigo is in the item's history", () => {
    const state = step(emptyItems(), { op: "create", title: "Old" }, "09:00:00", "Rigo");
    // Made before #69: opt-in flags, stored off, no flag change on record.
    state.items[0].flagged = false;
    expect(flagOffReason(state, state.items[0])).toBe("legacy");
    expect(itemsView(state).items[0].flagOff).toBe("legacy");
  });

  it("says rigo once he switched it off, on the item or in its log", () => {
    let state = step(emptyItems(), { op: "create", title: "New" }, "09:00:00", "Rigo");
    expect(itemsView(state).items[0].flagOff).toBeNull();
    state = step(state, { op: "flag", item: 1, flagged: false }, "09:01:00", "Rigo");
    expect(itemsView(state).items[0].flagOff).toBe("rigo");
    // An older item whose switch only shows in the log.
    const old = step(emptyItems(), { op: "create", title: "Old" }, "09:00:00", "Rigo");
    old.items[0].flagged = false;
    old.activity = [
      { at: at("08:00:00"), op: "flag", item: 1, by: "Rigo", actor: null, what: "flag off" },
    ];
    expect(flagOffReason(old, old.items[0])).toBe("rigo");
    // Off at creation from his page counts too; an unflaggable item says so.
    const made = step(
      emptyItems(),
      { op: "create", title: "X", flagged: false },
      "09:00:00",
      "Rigo",
    );
    expect(itemsView(made).items[0].flagOff).toBe("rigo");
    made.items[0].unflaggable = { reason: "schema" };
    expect(flagOffReason(made, made.items[0])).toBe("unflaggable");
  });
});
