import { describe, expect, it } from "vite-plus/test";

import {
  chatIdle,
  handOver,
  handoverMessage,
  handoversDue,
  HANDOVER_IDLE_MS,
  planHandovers,
} from "./backlogQueue.mjs";
import {
  addBacklogItem,
  liveAgentChat,
  projectView,
  queuedOn,
  setAgentRole,
  updateBacklogItem,
} from "./projects.mjs";
import { changeItems, wakeDue } from "./workItems.mjs";

const t0 = "2026-12-08T10:00:00.000Z";
const later = (ms) => new Date(Date.parse(t0) + ms).toISOString();
const idleNow = later(HANDOVER_IDLE_MS + 1000);

/** Precon with a maintenance chat "m" and a developer chat "d"; items a, b, c in Next. */
function repo() {
  const doc = {};
  setAgentRole(doc, "Precon", "m", "maintenance", t0);
  setAgentRole(doc, "Precon", "d", "developer", t0);
  setAgentRole(doc, "Other", "x", "maintenance", t0);
  for (const [id, title, kind] of [
    ["a", "Export drops alternates", "error"],
    ["b", "Bump sharp", "update"],
    ["c", "Dark grid header", "idea"],
  ])
    addBacklogItem(doc, { app: "Precon", title, kind, source: "Sentry" }, t0, id);
  return doc;
}
const queue = (doc, id, threadId, at = t0) => {
  const result = updateBacklogItem(doc, id, { queuedFor: threadId }, at);
  if (result.error) throw new Error(result.error);
  return result.item;
};
/** A chat whose last run ended at t0 and is now quiet. */
const quiet = (extra = {}) => ({ id: "m", status: "ready", latestRunCompletedAt: t0, ...extra });
const threadsOf = (map) => new Map(Object.entries(map));

describe("queueing a backlog item on an agent chat", () => {
  it("marks it queued for that chat and shows it under the agent, oldest first", () => {
    const doc = repo();
    queue(doc, "b", "m", later(1));
    queue(doc, "a", "m", later(2));
    expect(doc.backlog.b.queuedFor).toEqual({ threadId: "m", at: later(1) });
    const maintenance = projectView(doc, "Precon", Date.parse(t0)).roster.find(
      (agent) => agent.role === "maintenance",
    );
    expect(maintenance.chats[0].queued.map((q) => q.title)).toEqual([
      "Bump sharp",
      "Export drops alternates",
    ]);
  });

  it("pulls an item back with null", () => {
    const doc = repo();
    queue(doc, "a", "m");
    queue(doc, "a", null);
    expect(doc.backlog.a.queuedFor).toBeUndefined();
  });

  it("refuses a chat that isn't one of the repo's agents, and a done item", () => {
    const doc = repo();
    expect(updateBacklogItem(doc, "a", { queuedFor: "x" }, t0).error).toMatch(/Precon's agents/);
    expect(updateBacklogItem(doc, "a", { queuedFor: "nobody" }, t0).error).toMatch(/agents/);
    updateBacklogItem(doc, "a", { lane: "done" }, t0);
    expect(updateBacklogItem(doc, "a", { queuedFor: "m" }, t0).error).toMatch(/done/);
  });

  it("moving to Parked holds it back from every chat; queueing a parked item brings it to Next", () => {
    const doc = repo();
    queue(doc, "a", "m");
    updateBacklogItem(doc, "a", { lane: "parked" }, t0);
    expect(doc.backlog.a.queuedFor).toBeUndefined();
    queue(doc, "a", "d");
    expect(doc.backlog.a.lane).toBe("next");
    expect(doc.backlog.a.queuedFor.threadId).toBe("d");
  });
});

describe("chatIdle", () => {
  const now = Date.parse(idleNow);
  it("is idle when quiet for two minutes", () => {
    expect(chatIdle(quiet(), now)).toBe(true);
    expect(chatIdle(quiet(), Date.parse(later(60_000)))).toBe(false);
  });
  it("is not idle when working, asking, archived or never reported", () => {
    expect(chatIdle(quiet({ status: "running" }), now)).toBe(false);
    expect(chatIdle(quiet({ pendingRuntimeRequest: { kind: "approval" } }), now)).toBe(false);
    expect(chatIdle(quiet({ archivedAt: t0 }), now)).toBe(false);
    expect(chatIdle(undefined, now)).toBe(false);
  });
});

describe("handing over queued items", () => {
  it("hands the oldest queued item to an idle chat as a Work Item at Agent working", () => {
    const doc = repo();
    queue(doc, "c", "m", later(1));
    queue(doc, "a", "m", later(2));
    const handed = planHandovers(doc, threadsOf({ m: quiet() }), idleNow, () => "w1");
    expect(handed).toEqual([{ threadId: "m", backlogId: "c", workItem: 1 }]);

    const state = doc.workItems.m;
    const [item] = state.items;
    expect(item).toMatchObject({
      title: "Dark grid header",
      type: "feature",
      status: "agent",
      handedAt: idleNow,
      fromBacklog: { app: "Precon", id: "c" },
    });
    expect(doc.backlog.c).toMatchObject({ lane: "now", agent: "maintenance" });
    expect(doc.backlog.c.queuedFor).toBeUndefined();
    expect(doc.backlog.c.handedTo).toMatchObject({ threadId: "m", number: 1 });
    // One "do it next" wake, queued (never a steer), and no second change wake for the same item.
    expect(state.phoneWakes).toHaveLength(1);
    expect(state.phoneWakes[0].mode).toBe("queue");
    expect(state.phoneWakes[0].text).toContain("Dark grid header");
    expect(wakeDue(state, Date.parse(idleNow) + 60_000)).toBeNull();
    // Still queued: the newer one.
    expect(doc.backlog.a.queuedFor.threadId).toBe("m");
  });

  it("never hands over while the chat is working or not yet quiet for two minutes", () => {
    const doc = repo();
    queue(doc, "a", "m");
    expect(
      handoversDue(doc, threadsOf({ m: quiet({ status: "running" }) }), Date.parse(idleNow)),
    ).toEqual([]);
    expect(handoversDue(doc, threadsOf({ m: quiet() }), Date.parse(later(30_000)))).toEqual([]);
    expect(handoversDue(doc, threadsOf({}), Date.parse(idleNow))).toEqual([]);
  });

  it("holds the next item back while the chat has a Work Item at Agent working", () => {
    const doc = repo();
    queue(doc, "a", "m", later(1));
    queue(doc, "b", "m", later(2));
    planHandovers(doc, threadsOf({ m: quiet() }), idleNow, () => "w1");
    // Idle again later, but item #1 is still at Agent working: nothing more is handed over.
    const after = later(HANDOVER_IDLE_MS * 5);
    expect(planHandovers(doc, threadsOf({ m: quiet() }), after, () => "w2")).toEqual([]);
    // The agent moves #1 on to Test: the next one goes over.
    doc.workItems.m.items[0].status = "test";
    expect(planHandovers(doc, threadsOf({ m: quiet() }), after, () => "w2")).toEqual([
      { threadId: "m", backlogId: "b", workItem: 2 },
    ]);
  });

  it("an item of the chat's own at Agent working counts as busy too", () => {
    const doc = repo();
    queue(doc, "a", "m");
    doc.workItems = {
      m: changeItems(
        undefined,
        { op: "create", title: "Own work" },
        { at: t0, by: "Rigo", id: "o" },
      ).state,
    };
    doc.workItems.m.items[0].status = "agent";
    expect(handoversDue(doc, threadsOf({ m: quiet() }), Date.parse(idleNow))).toEqual([]);
  });

  it("never hands over a parked item, and only chats whose machine collects wakes", () => {
    const doc = repo();
    queue(doc, "a", "m");
    expect(handoversDue(doc, threadsOf({ m: quiet() }), Date.parse(idleNow), () => false)).toEqual(
      [],
    );
    doc.backlog.a.lane = "parked"; // as if parked by an older writer that left the mark
    expect(handoversDue(doc, threadsOf({ m: quiet() }), Date.parse(idleNow))).toEqual([]);
    expect(handOver(doc, "m", "a", idleNow, "w").error).toMatch(/parked/);
  });

  it("refuses an item pulled back meanwhile", () => {
    const doc = repo();
    queue(doc, "a", "m");
    queue(doc, "a", null);
    expect(handOver(doc, "m", "a", idleNow, "w").error).toMatch(/no longer queued/);
  });

  it("hands over to two chats in one pass, one item each", () => {
    const doc = repo();
    queue(doc, "a", "m");
    queue(doc, "b", "m", later(1));
    queue(doc, "c", "d");
    let n = 0;
    const handed = planHandovers(
      doc,
      threadsOf({ m: quiet(), d: quiet({ id: "d" }) }),
      idleNow,
      () => `w${++n}`,
    );
    expect(handed.map((h) => [h.threadId, h.backlogId])).toEqual([
      ["m", "a"],
      ["d", "c"],
    ]);
    expect(doc.backlog.c.agent).toBe("developer");
  });

  it("says where it came from and how to read it", () => {
    const text = handoverMessage({ app: "Precon", title: "Bump sharp" }, { number: 3 });
    expect(text).toContain("Precon backlog");
    expect(text).toContain("Work Item #3");
    expect(text).toContain("doesn't interrupt");
  });
});

describe("moving an item into Now (#15: Now goes to the Developer)", () => {
  /** The developer chat "d" is live, the maintenance chat "m" too unless said otherwise. */
  const live =
    (...threads) =>
    (doc, app, role) =>
      threads.find((id) => doc.work[id]?.app === app && doc.work[id]?.role === role) ?? null;
  const move = (doc, id, change, liveChat = live("d", "m")) => {
    const result = updateBacklogItem(doc, id, change, later(5), liveChat);
    if (result.error) throw new Error(result.error);
    return result.item;
  };

  it("queues it on the live Developer chat", () => {
    const doc = repo();
    const item = move(doc, "a", { lane: "now", position: "top" });
    expect(item).toMatchObject({ lane: "now", agent: "developer" });
    expect(item.queuedFor).toEqual({ threadId: "d", at: later(5) });
  });

  it("keeps it in Now for the Developer when it has no live chat", () => {
    const doc = repo();
    const item = move(doc, "a", { lane: "now" }, live());
    expect(item).toMatchObject({ lane: "now", agent: "developer" });
    expect(item.queuedFor).toBeUndefined();
  });

  it("keeps a queue it already had, and its agent", () => {
    const doc = repo();
    queue(doc, "a", "m");
    const item = move(doc, "a", { lane: "now" });
    expect(item).toMatchObject({ agent: "maintenance", queuedFor: { threadId: "m", at: t0 } });
  });

  it("re-queues on the agent the chip picks, and Nobody clears it", () => {
    const doc = repo();
    move(doc, "a", { lane: "now" });
    let item = move(doc, "a", { agent: "maintenance" });
    expect(item).toMatchObject({ lane: "now", agent: "maintenance" });
    expect(item.queuedFor.threadId).toBe("m");
    item = move(doc, "a", { agent: "frontend" });
    expect(item).toMatchObject({ lane: "now", agent: "frontend" });
    expect(item.queuedFor).toBeUndefined();
    item = move(doc, "a", { agent: null });
    expect(item).toMatchObject({ lane: "now", agent: null });
    item = move(doc, "a", { agent: "developer" });
    expect(item.queuedFor.threadId).toBe("d");
  });

  it("queueing a Now item on a chat makes that chat's agent have it", () => {
    const doc = repo();
    move(doc, "a", { lane: "now" });
    const item = move(doc, "a", { queuedFor: "m" });
    expect(item).toMatchObject({ agent: "maintenance", queuedFor: { threadId: "m" } });
  });

  it("parking lets the agent and the queue go, and Undo puts both back", () => {
    const doc = repo();
    const inNow = move(doc, "a", { lane: "now" });
    const parked = move(doc, "a", { lane: "parked" });
    expect(parked).toMatchObject({ lane: "parked", agent: null });
    expect(parked.queuedFor).toBeUndefined();
    expect(queuedOn(doc, "d")).toEqual([]);
    // The page's Undo sends what the row had.
    const back = move(doc, "a", {
      lane: "now",
      agent: inNow.agent,
      queuedFor: inNow.queuedFor.threadId,
    });
    expect(back).toMatchObject({ lane: "now", agent: "developer", queuedFor: { threadId: "d" } });
    // And Undo of the first move: back to Next, nobody, no queue.
    const next = move(doc, "a", { lane: "next", queuedFor: null });
    expect(next).toMatchObject({ lane: "next", agent: null });
    expect(next.queuedFor).toBeUndefined();
  });

  it("an explicit Nobody on the move (Steer) doesn't queue it", () => {
    const doc = repo();
    const item = move(doc, "a", { lane: "now", agent: null });
    expect(item).toMatchObject({ lane: "now", agent: null });
    expect(item.queuedFor).toBeUndefined();
  });
});

describe("an agent's live chat (#15)", () => {
  const now = Date.parse(later(60_000));
  const seen = (extra = {}) => ({
    seenAt: later(30_000),
    archived: false,
    running: false,
    ...extra,
  });

  it("skips archived, quiet and unreported chats; prefers a running one", () => {
    const doc = repo();
    setAgentRole(doc, "Precon", "d2", "developer", later(1));
    setAgentRole(doc, "Precon", "d3", "developer", later(2));
    expect(liveAgentChat(doc, "Precon", "developer", new Map(), now)).toBeNull();
    const presence = new Map([
      ["d", seen({ running: true })],
      ["d2", seen()],
      ["d3", seen({ archived: true })],
    ]);
    expect(liveAgentChat(doc, "Precon", "developer", presence, now)).toBe("d");
    presence.set("d", seen({ seenAt: "2026-12-01T00:00:00.000Z", running: true }));
    expect(liveAgentChat(doc, "Precon", "developer", presence, now)).toBe("d2");
    expect(liveAgentChat(doc, "Precon", "frontend", presence, now)).toBeNull();
  });
});
