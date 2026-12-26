import { afterEach, describe, expect, it } from "vite-plus/test";

import { needsView } from "./phoneNow.mjs";
import { changeItems, emptyItems, setStatusRule } from "./workItems.mjs";

// Test is for Rigo. An agent can't park an item there with nothing for him, and items
// already sitting there show on his Me list as stuck with an agent.
let n = 0;
const step = (state, body, by = "Rigo") => {
  n += 1;
  const at = `2026-12-07T10:${String(n).padStart(2, "0")}:00Z`;
  const result = changeItems(state, body, { at, by, id: `id${n}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};
const attempt = (state, body, by = "agent") =>
  changeItems(state, body, { at: "2026-12-07T11:00:00Z", by, id: "x" });
const chats = new Map([["a", { environmentId: "e1", title: "Precon" }]]);
const created = () => step(emptyItems(), { op: "create", title: "Export drops alternates" });
const toTest = { op: "status", item: 1, status: "test" };

afterEach(() => setStatusRule({ marks: false }));

describe("moving to Test with the flag on", () => {
  it("refuses an agent's move with nothing open for Rigo, and says what to do", () => {
    setStatusRule({ marks: true, testGuard: true });
    const refused = attempt(created(), toTest);
    expect(refused.error).toMatch(/Nothing open for Rigo on #1/);
    expect(refused.error).toMatch(/items test 1/);
    expect(refused.error).toMatch(/waiting/);
  });

  it("takes the move with a page on his review queue, and Rigo's own move", () => {
    setStatusRule({ marks: true, testGuard: true });
    const reviewing = step(
      created(),
      {
        op: "comment",
        item: 1,
        kind: "review",
        review: "mockup",
        text: "Mark the export",
        link: "https://hub/x",
      },
      "agent",
    );
    expect(attempt(reviewing, toTest).error).toBeUndefined();
    expect(attempt(created(), toTest, "Rigo").error).toBeUndefined();
  });

  it("exempts a plumbing item passing on its recorded check", () => {
    setStatusRule({ marks: true, testGuard: true });
    const plumbing = created();
    plumbing.items[0].kind = "plumbing";
    plumbing.items[0].check = { by: "agent", at: "2026-12-07T10:30:00Z", text: "ran it" };
    expect(attempt(plumbing, toTest).error).toBeUndefined();
  });

  it("keeps the old move with the flag off", () => {
    expect(attempt(created(), toTest).error).toBeUndefined();
  });
});

describe("Stuck with an agent", () => {
  const bare = () => step(created(), toTest, "agent");
  const later = Date.parse("2026-12-07T14:00:00Z");

  it("lists an item quiet at Test with nothing for Rigo, with the chat and since when", () => {
    const view = needsView({ a: bare() }, chats, [], later, {}, new Map(), [], { stuck: true });
    expect(view.stuck).toEqual([
      expect.objectContaining({
        threadId: "a",
        chat: "Precon",
        item: expect.objectContaining({ number: 1, title: "Export drops alternates" }),
        since: expect.stringMatching(/^2026-12-07T10:/),
      }),
    ]);
  });

  it("leaves out a recent move, an item with a card for Rigo, and the flag off", () => {
    const state = bare();
    const soon = Date.parse("2026-12-07T10:30:00Z");
    expect(
      needsView({ a: state }, chats, [], soon, {}, new Map(), [], { stuck: true }).stuck,
    ).toEqual([]);
    const proved = step(
      state,
      {
        op: "comment",
        item: 1,
        kind: "proof",
        level: "e2e",
        text: "Exported a bid with alternates",
        images: ["0123456789abcdef01234567.png"],
      },
      "agent",
    );
    const carded = step(
      proved,
      {
        op: "comment",
        item: 1,
        kind: "test",
        build: "abc1234",
        preview: "http://localhost:5173/",
        text: "Export a bid",
        judge: "Whether the export keeps its alternates",
      },
      "agent",
    );
    expect(
      needsView({ a: carded }, chats, [], later, {}, new Map(), [], { stuck: true }).stuck,
    ).toEqual([]);
    expect(needsView({ a: state }, chats, [], later).stuck).toBeUndefined();
  });
});
