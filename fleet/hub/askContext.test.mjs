import { describe, expect, it } from "vite-plus/test";

import { contextGap, whereItSits } from "./askContext.mjs";
import { hubFlags } from "./hubFlags.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const AT = "2026-12-27T10:00:00.000Z";
const on = { askContext: true };
const run = (state, body, extra = {}) =>
  changeItems(state, body, { at: AT, by: "agent", id: "q1", hubFlags: on, ...extra });
const made = (state, body) => {
  const result = changeItems(state, body, { at: AT, by: "agent", id: `i${body.title.length}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};
// A charter (#1) and its milestone M2 (#2).
const withMilestone = () => {
  const charter = made(emptyItems(), {
    op: "create",
    type: "feature",
    title: "Rework the feedback cycle",
    details: "CHARTER (feature)",
  });
  return made(charter, {
    op: "create",
    type: "feature",
    title: "M2 Context on everything that reaches you",
    details: "Charter: #1",
  });
};
const context = {
  why: "Picks how a question reaches Rigo",
  background: ["27 Dec: you approved the pilot plan", "M1 merged this morning"],
  changes: "Which shape every ask takes from tomorrow",
};
const ask = (fields = {}) => ({
  op: "comment",
  item: 2,
  kind: "question",
  type: "question",
  text: "Show the context lines folded or open?",
  options: ["Folded: one tap opens them", "Open: always shown"],
  rec: "Folded",
  ...context,
  ...fields,
});

describe("context lines on everything that reaches Rigo (#229)", () => {
  it("names each missing line", () => {
    expect(contextGap({})).toMatch(/--why.*--background.*--changes/);
    expect(contextGap({ ...context, background: [" "] })).toMatch(/--background/);
    expect(contextGap(context)).toBeNull();
  });

  it("refuses an ask without what happened so far", () => {
    const result = run(withMilestone(), ask({ background: undefined }));
    expect(result.error).toMatch(/^Refused: .*--background/);
  });

  it("refuses a block or an Agent asks question without its why", () => {
    const block = run(withMilestone(), {
      op: "block",
      item: 2,
      kind: "stuck",
      text: "The preview won't start",
      type: "blocking",
      ...context,
      why: "",
    });
    expect(block.error).toMatch(/--why/);
    const general = run(withMilestone(), {
      op: "ask-general",
      text: "Ship it tonight?",
      options: ["Yes: ships tonight", "No: waits a day"],
      rec: "Yes",
      type: "question",
      why: "A release is ready",
      background: ["Tests pass"],
    });
    expect(general.error).toMatch(/--changes/);
  });

  it("refuses a review without its context", () => {
    const result = run(withMilestone(), {
      op: "comment",
      item: 2,
      kind: "review",
      review: "mockup",
      text: "Mark the four screens",
      link: "https://hub.example/a/abc",
    });
    expect(result.error).toMatch(/--why.*--background.*--changes/);
  });

  it("puts where it sits on top of the background: charter, milestone, item", () => {
    const result = run(withMilestone(), ask());
    expect(result.error).toBeUndefined();
    const question = result.state.items[1].comments.at(-1);
    expect(question.background).toEqual([
      "Where it sits: Charter #1 Rework the feedback cycle › M2 › #2 M2 Context on everything that reaches you",
      ...context.background,
    ]);
  });

  it("keeps a review's context", () => {
    const result = run(withMilestone(), {
      op: "comment",
      item: 2,
      kind: "review",
      review: "mockup",
      text: "Mark the four screens",
      link: "https://hub.example/a/abc",
      ...context,
    });
    const card = result.state.items[1].comments.at(-1);
    expect(card.why).toBe(context.why);
    expect(card.changes).toBe(context.changes);
    expect(card.background[0]).toMatch(/^Where it sits: Charter #1/);
  });

  it("an item outside a charter sits as itself; Agent asks as the chat's", () => {
    const state = made(emptyItems(), { op: "create", type: "bug", title: "Login loops" });
    expect(whereItSits(state.items[0], state.items)).toBe("Where it sits: #1 Login loops");
    expect(whereItSits(null, [], { general: true })).toMatch(/Agent asks/);
  });

  it("asks as before with the flag off", () => {
    const result = run(withMilestone(), ask({ background: undefined, why: undefined }), {
      hubFlags: {},
    });
    expect(result.error).toBeUndefined();
    expect(result.state.items[1].comments.at(-1).background).toBeUndefined();
  });

  it("a status (--type info) needs no context", () => {
    const result = run(withMilestone(), {
      op: "block",
      item: 2,
      kind: "issue",
      text: "Merged, waiting on the preview",
      type: "info",
    });
    expect(result.error).toBeUndefined();
  });
});

describe("the Front-end agent only proposes items (#229)", () => {
  const frontEnd = () => ({ ...emptyItems(), record: "Precon|frontend" });
  const create = {
    op: "create",
    type: "feature",
    title: "Bids: show alternates",
    why: "You asked for it in the chat",
  };

  it("its new item waits for Rigo's Allow", () => {
    const result = run(frontEnd(), create, { role: "dev" });
    expect(result.error).toBeUndefined();
    expect(result.pending?.text).toMatch(/^Allow\? /);
    expect(result.state.items).toHaveLength(0);
  });

  it("Rigo's Allow creates it", () => {
    const asked = run(frontEnd(), create, { role: "dev" });
    const allowed = changeItems(
      asked.state,
      { op: "chat-ask-answer", chatAsk: asked.pending.id, answer: "Allow" },
      { at: AT, by: "rigo", id: "a1", hubFlags: on, role: "rigo" },
    );
    expect(allowed.error).toBeUndefined();
    expect(allowed.state.items.map((item) => item.title)).toEqual(["Bids: show alternates"]);
  });

  it("the Developer agent still creates its own", () => {
    const result = run({ ...emptyItems(), record: "Precon|developer" }, create, { role: "dev" });
    expect(result.state.items).toHaveLength(1);
  });

  it("the Front-end agent creates as before with the flag off", () => {
    const result = run(frontEnd(), create, { role: "dev", hubFlags: {} });
    expect(result.state.items).toHaveLength(1);
  });
});

describe("its flag", () => {
  it("is on in the preview, off on live until released", () => {
    expect(hubFlags({ environment: "preview" }).askContext).toBe(true);
    expect(hubFlags({ flags: { flags: {} } }).askContext).toBe(false);
  });
});
