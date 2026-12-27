import { describe, expect, it } from "vite-plus/test";

import { contextGap, whereItSits } from "./askContext.mjs";
import { buildsMilestone } from "./charters.mjs";
import { hubFlags } from "./hubFlags.mjs";
import { addTicket, updateTicket } from "./projects.mjs";
import { nextBacked } from "./staleAsks.mjs";
import { ticketOnYou } from "./ticketAsk.mjs";
import { changeItems, emptyItems } from "./workItems.mjs";

const AT = "2026-12-27T10:00:00.000Z";
const on = { askContext: true, askContextRules: true };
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

  it("refuses nothing while only the item's flag is on: older desk tools send no context", () => {
    const result = run(withMilestone(), ask({ background: undefined, why: undefined }), {
      hubFlags: { askContext: true },
    });
    expect(result.error).toBeUndefined();
    expect(result.state.items[1].comments.at(-1).background[0]).toMatch(/^Where it sits/);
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
    background: ["27 Dec: Rigo asked in the chat"],
  };

  it("its new item waits for Rigo's Allow, with what led to it and where it would sit", () => {
    const result = run(frontEnd(), create, { role: "dev" });
    expect(result.error).toBeUndefined();
    expect(result.pending?.text).toMatch(/^Allow\? /);
    expect(result.pending.background).toEqual([
      "Where it sits: #1 Bids: show alternates",
      "27 Dec: Rigo asked in the chat",
    ]);
    expect(result.pending.pending.body.background).toBeUndefined();
    expect(result.state.items).toHaveLength(0);
  });

  it("a proposal without what led to it is refused", () => {
    const result = run(frontEnd(), { ...create, background: undefined }, { role: "dev" });
    expect(result.error).toMatch(/--background/);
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

describe("its flags", () => {
  it("are on in the preview, off on live until released", () => {
    expect(hubFlags({ environment: "preview" })).toMatchObject({
      askContext: true,
      askContextRules: true,
    });
    expect(hubFlags({ flags: { flags: {} } })).toMatchObject({
      askContext: false,
      askContextRules: false,
    });
  });

  it("the refusal has its own flag, held until every machine has the new desk tool", () => {
    const flags = { flags: { "77167126df2c": { stage: "everyone" } } };
    expect(hubFlags({ flags })).toMatchObject({ askContext: true, askContextRules: false });
  });
});

describe("test cards carry the context lines too", () => {
  const proved = () => {
    const state = run(withMilestone(), {
      op: "comment",
      item: 2,
      kind: "proof",
      level: "e2e",
      text: "Walked the context lines",
      images: ["0123456789abcdef01234567.png"],
    }).state;
    return state;
  };
  const card = (fields = {}) => ({
    op: "comment",
    item: 2,
    kind: "test",
    text: "Context lines\n1. Open the ask on Needs you\n2. Look at how its context reads",
    judge: "Whether an ask reads without the chat",
    build: "abc1234",
    preview: "https://zbook.example.ts.net:8740/repos/x?item=2",
    ...context,
    ...fields,
  });

  it("refuses a card without what happened so far", () => {
    expect(run(proved(), card({ background: undefined }), { id: "t1" }).error).toMatch(
      /--background/,
    );
  });

  it("keeps the card's context, with where it sits on top", () => {
    const posted = run(proved(), card(), { id: "t1" });
    expect(posted.error).toBeUndefined();
    expect(posted.comment.changes).toBe(context.changes);
    expect(posted.comment.background[0]).toBe(
      "Where it sits: Charter #1 Rework the feedback cycle › M2 › #2 M2 Context on everything that reaches you",
    );
  });

  it("a replaced card keeps its context and its place", () => {
    const posted = run(proved(), card(), { id: "t1" });
    const replaced = run(
      posted.state,
      {
        op: "replace-test",
        item: 2,
        test: "t1",
        text: "Context lines\n1. Open the ask on Needs you\n2. Look at how its lines read",
        background: ["28 Dec: the lines were reworded"],
      },
      { id: "t2" },
    );
    expect(replaced.error).toBeUndefined();
    expect(replaced.comment.background).toEqual([
      "Where it sits: Charter #1 Rework the feedback cycle › M2 › #2 M2 Context on everything that reaches you",
      "28 Dec: the lines were reworded",
    ]);
    expect(replaced.comment.changes).toBe(context.changes);
  });
});

describe("a ticket's question carries the context lines too", () => {
  const doc = () => {
    const made = { workItems: {} };
    addTicket(made, { app: "Precon", type: "request", title: "PM fix" }, AT, "t1");
    updateTicket(made, "t1", { agent: "chat-1" }, AT, null);
    return made;
  };
  const askOf = (fields = {}) => ({
    state: "you",
    ask: {
      text: "Send the fix to the PM today?",
      options: ["Send: the PM gets it today", "Hold: waits for tomorrow"],
      rec: "Send",
      changes: "When the PM hears back",
      ...fields,
    },
  });

  it("is refused without them, and filed with where it sits when given", () => {
    const refused = ticketOnYou(doc(), "t1", askOf(), AT, "s1", { hubFlags: on });
    expect(refused.error).toMatch(/--why.*--background/);
    const filed = doc();
    const result = ticketOnYou(
      filed,
      "t1",
      askOf({ why: "The PM asked twice", background: ["26 Dec: the PM reported it"] }),
      AT,
      "s1",
      { hubFlags: on },
    );
    expect(result.error).toBeUndefined();
    const question = filed.workItems["chat-1"].generalAsks.comments.at(-1);
    expect(question.background[0]).toMatch(/^Where it sits: this chat's Agent asks/);
  });
});

describe("a chat building its own milestone backs its Next line", () => {
  it("counts an item of a charter the agent is building", () => {
    const state = run(withMilestone(), {
      op: "progress",
      item: 2,
      stage: "building",
      text: "Building the context lines",
    }).state;
    const items = state.items.map((item) =>
      item.number === 2 ? { ...item, status: "agent" } : item,
    );
    expect(buildsMilestone(items)).toBe(true);
    expect(nextBacked({ building: buildsMilestone(items) })).toBe(true);
    expect(buildsMilestone(items.map((item) => ({ ...item, details: "" })))).toBe(false);
    expect(nextBacked({})).toBe(false);
  });
});
