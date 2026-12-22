import { afterEach, describe, expect, it } from "vite-plus/test";

import { needsView } from "./phoneNow.mjs";
import { changeItems, emptyItems, setStatusRule, waitsOnRigo } from "./workItems.mjs";

// Waiting hides an item from Rigo's Needs you, so an agent can't park one there on him
// with nothing asked; items already waiting on him show on his Me list as stuck with an agent.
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
const created = () => step(emptyItems(), { op: "create", title: "Charter milestone M3" });
const waitOn = (reason) => ({ op: "status", item: 1, status: "waiting", reason });
const later = Date.parse("2026-12-07T14:00:00Z");

afterEach(() => setStatusRule({ marks: false }));

describe("what reads as a wait on Rigo", () => {
  it("takes the reasons agents wrote, and leaves a mention or someone else alone", () => {
    expect(waitsOnRigo("Rigo's approval of charter #8 (asked 2026-12-21)")).toBe(true);
    expect(waitsOnRigo("On Rigo: nothing left to build; waiting for him to mark it Done")).toBe(
      true,
    );
    expect(waitsOnRigo("go-ahead asked in chat")).toBe(true);
    expect(waitsOnRigo("waiting for Rigo to mark it Done")).toBe(true);
    expect(
      waitsOnRigo(
        "Hub gate refuses precon-next despite Rigo's Allow; card goes up once it accepts",
      ),
    ).toBe(false);
    expect(waitsOnRigo("accounting re-check of JR 52387")).toBe(false);
  });
});

describe("moving to Waiting with the flag on", () => {
  it("refuses an agent's wait on Rigo and says to ask him instead", () => {
    setStatusRule({ marks: true, waitGuard: true });
    const refused = attempt(created(), waitOn("Rigo's approval of charter #8"));
    expect(refused.error).toMatch(/#1 can't wait on Rigo/);
    expect(refused.error).toMatch(/items ask 1/);
    expect(refused.error).toMatch(/items test 1/);
  });

  it("takes a wait on someone else, and Rigo's own wait", () => {
    setStatusRule({ marks: true, waitGuard: true });
    expect(attempt(created(), waitOn("accounting re-check")).error).toBeUndefined();
    expect(attempt(created(), waitOn("Rigo's approval"), "Rigo").error).toBeUndefined();
  });

  it("keeps the old move with the flag off", () => {
    expect(attempt(created(), waitOn("Rigo's approval")).error).toBeUndefined();
  });
});

describe("Stuck with an agent", () => {
  const waiting = (reason, by = "agent") => step(created(), waitOn(reason), by);
  const view = (state, stuckWaiting = true) =>
    needsView({ a: state }, chats, [], later, {}, new Map(), [], { stuck: true, stuckWaiting });

  it("lists an agent's item waiting on Rigo, with its reason and since when", () => {
    expect(view(waiting("On Rigo: waiting for him to mark it Done")).stuck).toEqual([
      expect.objectContaining({
        threadId: "a",
        chat: "Precon",
        item: expect.objectContaining({ number: 1, title: "Charter milestone M3" }),
        since: expect.stringMatching(/^2026-12-07T10:/),
        waiting: "On Rigo: waiting for him to mark it Done",
      }),
    ]);
  });

  it("leaves out a wait on someone else, Rigo's own wait, and the flag off", () => {
    expect(view(waiting("accounting re-check")).stuck).toEqual([]);
    expect(view(waiting("Rigo's approval", "Rigo")).stuck).toEqual([]);
    expect(view(waiting("Rigo's approval"), false).stuck).toEqual([]);
  });
});
