import { afterEach, describe, expect, it } from "vite-plus/test";

import { hubFlags } from "./hubFlags.mjs";
import { howItWorks } from "./howItWorks.mjs";
import { changeItems } from "./fixtures/reviewReady.mjs";
import {
  chatMode,
  emptyItems,
  itemsView,
  MODE_ASK,
  planWake,
  setTypedRealtime,
} from "./workItems.mjs";

const at = (time) => `2026-12-29T${time}.000Z`;
const step = (state, body, time) => {
  const result = changeItems(state, body, { at: at(time), by: "Rigo", id: `w${time}` });
  if (result.error) throw new Error(result.error);
  return result.state;
};
/** A chat stored as Hands-on (the default) with one new item, waiting to be told. */
const handsOnChat = () => step(emptyItems(), { op: "create", title: "Fix header" }, "15:00:01");

describe("#239: typed chats still stored as Hands-on work as Realtime", () => {
  afterEach(() => setTypedRealtime(false));

  it("reads a typed chat's Hands-on as Realtime; Later and untyped chats keep theirs", () => {
    for (const role of ["frontend", "developer", "maintenance", "support"])
      expect(chatMode("handson", role, true), role).toBe("realtime");
    expect(chatMode("handson", null, true)).toBe("handson");
    expect(chatMode("handson", "project", true)).toBe("handson");
    expect(chatMode("handson", "monitoring", true)).toBe("handson");
    expect(chatMode("later", "developer", true)).toBe("later");
    expect(chatMode("realtime", null, true)).toBe("realtime");
    expect(chatMode("interactive", "developer", true)).toBe("realtime");
  });

  it("changes nothing with the flag off", () => {
    expect(chatMode("handson", "developer", false)).toBe("handson");
    expect(chatMode("handson", "developer")).toBe("handson");
  });

  it("the hub's wake tells a typed chat Realtime, without rewriting the stored mode", () => {
    setTypedRealtime(true);
    const state = planWake(handsOnChat(), "t1", at("15:00:15"), "developer");
    expect(state.wake.text).toContain(MODE_ASK.realtime);
    expect(state.wake.text).not.toContain("Hands-on:");
    expect(state.mode).toBe("handson");
  });

  it("a plain chat, or the flag off, still hears Hands-on", () => {
    setTypedRealtime(true);
    expect(planWake(handsOnChat(), "t1", at("15:00:15"), null).wake.text).toContain(
      MODE_ASK.handson,
    );
    setTypedRealtime(false);
    expect(planWake(handsOnChat(), "t1", at("15:00:15"), "developer").wake.text).toContain(
      MODE_ASK.handson,
    );
  });

  it("a paused typed chat stays Later", () => {
    setTypedRealtime(true);
    const paused = step(handsOnChat(), { op: "mode", mode: "later" }, "15:00:02");
    expect(itemsView(paused, "developer").mode).toBe("later");
  });

  it("items show and the how-it-works page read the same mode", () => {
    setTypedRealtime(true);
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

  it("is a hub flag, on in the preview", () => {
    expect(hubFlags({ environment: "preview" }).typedRealtime).toBe(true);
    expect(hubFlags({ environment: "live", flags: { flags: {} } }).typedRealtime).toBe(false);
  });
});
