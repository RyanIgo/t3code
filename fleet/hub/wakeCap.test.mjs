// Every wake queued on a chat shares one cap, so a batch decision or phone
// message no longer trims older audit wakes with a smaller one.
import { describe, expect, it } from "vite-plus/test";

import { MAX_PHONE_WAKES, queueWake, tellAgent } from "./workItems.mjs";

const wakes = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: `fleet-wake:audit-${i}`, at: "x", mode: "queue" }));

describe("one cap for the wake queue (#177)", () => {
  it("keeps 15 queued audit wakes when a phone message or batch decision is added", () => {
    const state = { phoneWakes: wakes(15) };
    tellAgent(state, "Rigo approved release batch #1.", "next", { at: "y", id: "b1" });
    expect(state.phoneWakes).toHaveLength(16);
    expect(state.phoneWakes[0].id).toBe("fleet-wake:audit-0");
  });

  it("trims every writer to the same named cap", () => {
    const state = { phoneWakes: wakes(MAX_PHONE_WAKES) };
    queueWake(state, { id: "fleet-wake:new", at: "y", mode: "queue" });
    expect(state.phoneWakes).toHaveLength(MAX_PHONE_WAKES);
    expect(state.phoneWakes.at(-1).id).toBe("fleet-wake:new");
  });

  it("holds a moved wake past the cap only while it can still be delivered", () => {
    const state = {
      phoneWakes: [
        { id: "expired", at: "2026-12-14T10:00:00.000Z", kept: true },
        { id: "waiting", at: "2026-12-16T09:00:00.000Z", kept: true },
      ],
    };
    for (let index = 0; index <= MAX_PHONE_WAKES; index += 1)
      queueWake(state, { id: `new-${index}`, at: "2026-12-16T10:00:00.000Z" });
    const ids = state.phoneWakes.map((wake) => wake.id);
    expect(ids).not.toContain("expired");
    expect(ids).toContain("waiting");
    expect(ids).toHaveLength(MAX_PHONE_WAKES + 1);
  });

  it("an expired wake never takes a live one's place, wherever it stands in the list", () => {
    const fresh = Array.from({ length: MAX_PHONE_WAKES - 1 }, (_, index) => ({
      id: `fresh-${index}`,
      at: "2026-12-16T09:00:00.000Z",
    }));
    const expired = { id: "expired", at: "2026-12-15T09:30:00.000Z", kept: true };
    const state = { phoneWakes: [...fresh, expired] };
    queueWake(state, { id: "new", at: "2026-12-16T10:00:00.000Z" });
    expect(state.phoneWakes.map((wake) => wake.id)).toEqual([
      ...fresh.map((wake) => wake.id),
      "new",
    ]);
  });
});
