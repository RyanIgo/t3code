// #177 code review: every wake queued on a chat shares one cap, so a batch decision or phone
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
});
