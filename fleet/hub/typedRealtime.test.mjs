import { describe, expect, it } from "vite-plus/test";

import { howItWorks } from "./howItWorks.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import { chatMode, emptyItems, itemsView, MODE_ASK, planWake } from "./workItems.mjs";

const at = (time) => `2026-12-29T${time}.000Z`;
const step = (state, body, time) => {
  const result = changeItems(state, body, { at: at(time), by: "Rigo", id: `w${time}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};
/** A chat stored as Hands-on (the default) with one new item, waiting to be told. */
const handsOnChat = () => step(emptyItems(), { op: "create", title: "Fix header" }, "15:00:01");

describe("#239: typed chats still stored as Hands-on work as Realtime", () => {
  it("reads a typed chat's Hands-on as Realtime; Later and untyped chats keep theirs", () => {
    for (const role of ["frontend", "developer", "maintenance", "support"])
      expect(chatMode("handson", role), role).toBe("realtime");
    expect(chatMode("handson", null)).toBe("handson");
    expect(chatMode("handson", "project")).toBe("handson");
    expect(chatMode("handson", "monitoring")).toBe("handson");
    expect(chatMode("later", "developer")).toBe("later");
    expect(chatMode("realtime", null)).toBe("realtime");
    expect(chatMode("interactive", "developer")).toBe("realtime");
  });

  it("the hub's wake tells a typed chat Realtime, without rewriting the stored mode", () => {
    const state = planWake(handsOnChat(), "t1", at("15:00:15"), "developer");
    expect(state.wake.text).toContain(MODE_ASK.realtime);
    expect(state.wake.text).not.toContain("Hands-on:");
    expect(state.mode).toBe("handson");
  });

  it("a plain chat still hears Hands-on", () => {
    expect(planWake(handsOnChat(), "t1", at("15:00:15"), null).wake.text).toContain(
      MODE_ASK.handson,
    );
  });

  it("a paused typed chat stays Later", () => {
    const paused = step(handsOnChat(), { op: "mode", mode: "later" }, "15:00:02");
    expect(itemsView(paused, "developer").mode).toBe("later");
  });

  it("items show and the how-it-works page read the same mode", () => {
    expect(itemsView(handsOnChat(), "frontend").mode).toBe("realtime");
    expect(itemsView(handsOnChat(), null).mode).toBe("handson");
    const view = howItWorks({
      threadId: "t1",
      state: handsOnChat(),
      work: { t1: { app: "fleet", role: "developer" } },
      reports: [],
      nowMs: Date.parse(at("15:00:15")),
      modeAsk: MODE_ASK,
      modeOf: chatMode,
    });
    expect(view.mode).toBe("realtime");
    expect(view.rules.mode).toBe(MODE_ASK.realtime);
  });
});
