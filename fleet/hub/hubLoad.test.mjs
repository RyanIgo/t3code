import * as NodeEvents from "node:events";

import { describe, expect, it } from "vite-plus/test";

import {
  CALL_HIGH_MS,
  HUB_LOAD_THREAD,
  LOAD_ALERT_MS,
  loadMonitor,
  memoryMonitor,
  RESTART_EVERY_MS,
  notesCache,
  restartGate,
  routeName,
} from "./hubLoad.mjs";

describe("the notes parsed once per saved version", () => {
  const store = (document, version = 1) => {
    const state = { reads: 0, record: { version, document: JSON.stringify(document) } };
    return { state, read: () => (state.reads++, state.record) };
  };

  it("parses once while the version stands, again after a save", () => {
    const { state, read } = store({ workItems: { a: { items: [] } } });
    const cache = notesCache(read);
    const first = cache.get();
    expect(cache.get()).toBe(first);
    expect(cache.get()).toBe(first);
    state.record = { version: 2, document: JSON.stringify({ workItems: {} }) };
    const second = cache.get();
    expect(second).not.toBe(first);
    expect(second).toEqual({ workItems: {} });
  });

  it("fresh() is a copy of its own: editing it leaves the shared one alone", () => {
    const { read } = store({ work: { t: { role: "dev" } } });
    const cache = notesCache(read);
    const draft = cache.fresh();
    draft.work.t.role = "auditor";
    expect(cache.get().work.t.role).toBe("dev");
  });

  it("frozen on a preview hub, so a stray edit of the shared one fails loudly", () => {
    const { read } = store({ work: { t: { role: "dev" } } });
    const shared = notesCache(read, { freeze: true }).get();
    expect(() => {
      shared.work.t.role = "auditor";
    }).toThrow(TypeError);
  });

  it("an empty or broken record reads as an empty document", () => {
    expect(notesCache(() => ({ version: 0, document: null })).get()).toEqual({});
    expect(notesCache(() => ({ version: 3, document: "{" })).get()).toEqual({});
  });

  it("a 2.9 MB document: a hundred reads cost one parse", () => {
    const big = { workItems: {} };
    for (let i = 0; i < 400; i++)
      big.workItems[`t${i}`] = { items: Array(40).fill({ text: "x".repeat(150) }) };
    const { read } = store(big);
    const parse = JSON.parse;
    let parses = 0;
    JSON.parse = (...args) => (parses++, parse(...args));
    try {
      const cache = notesCache(read);
      for (let i = 0; i < 100; i++) cache.get();
    } finally {
      JSON.parse = parse;
    }
    expect(parses).toBe(1);
  });
});

describe("call times and the overload alert", () => {
  const t0 = Date.parse("2026-12-15T10:40:00.000Z");

  it("folds ids out of route names", () => {
    expect(routeName("GET", "/fleet/wake")).toBe("GET /fleet/wake");
    expect(routeName("POST", "/fleet/workitems/mcp%3Alaunch%3A60ae/x")).toBe(
      "POST /fleet/workitems/*",
    );
  });

  it("CPU high for ten minutes raises one Needs you entry; it clears when the CPU eases", () => {
    const load = loadMonitor();
    for (let at = t0; at <= t0 + LOAD_ALERT_MS; at += 30_000) load.cpu(0.9, at);
    const [need] = load.needs(t0 + LOAD_ALERT_MS);
    expect(need).toMatchObject({ threadId: "hub:load", kind: "stuck", agent: "Hub", options: [] });
    expect(need.text).toMatch(/overloaded since 10:40Z: CPU at 90%/);
    expect(load.needs(t0 + LOAD_ALERT_MS - 30_000 - 1)).toHaveLength(0);
    load.cpu(0.2, t0 + LOAD_ALERT_MS + 30_000);
    expect(load.needs(t0 + LOAD_ALERT_MS + 30_000)).toEqual([]);
  });

  it("a healthy hub answers needs() without rebuilding the diagnostics view", () => {
    const load = loadMonitor();
    for (let at = t0; at <= t0 + LOAD_ALERT_MS; at += 1_000) {
      load.call("GET /fleet/wake", 5, at);
      load.cpu(0.2, at);
    }
    let views = 0;
    const view = load.view;
    load.view = (...args) => {
      views++;
      return view.apply(load, args);
    };
    expect(load.needs(t0 + LOAD_ALERT_MS)).toEqual([]);
    expect(views).toBe(0);
  });

  it("a short spike doesn't alert", () => {
    const load = loadMonitor();
    load.cpu(0.95, t0);
    load.cpu(0.95, t0 + 60_000);
    load.cpu(0.1, t0 + 90_000);
    expect(load.needs(t0 + LOAD_ALERT_MS + 90_000)).toEqual([]);
  });

  it("calls slow for ten minutes alert too, naming the time; the view lists the costliest routes", () => {
    const load = loadMonitor();
    for (let at = t0; at <= t0 + LOAD_ALERT_MS; at += 30_000) {
      load.call("GET /fleet/wake", CALL_HIGH_MS + 1500, at);
      load.call("POST /fleet/chats", 40, at);
      load.cpu(0.3, at);
    }
    const [need] = load.needs(t0 + LOAD_ALERT_MS);
    expect(need.text).toMatch(/calls taking 4\.5 s/);
    expect(load.view(t0 + LOAD_ALERT_MS).calls.routes[0]).toMatchObject({
      route: "GET /fleet/wake",
    });
  });
});

describe("the hub's memory", () => {
  const t0 = Date.parse("2026-12-17T12:00:00.000Z");
  const sampled = (memory, share, at) => memory.sample(share * 1000, at);

  it("warns once while memory is high, and clears by itself once it has eased", () => {
    const memory = memoryMonitor({ limit: 1000 });
    expect(sampled(memory, 0.65, t0)).toBe(false);
    expect(memory.needs()).toEqual([]);
    sampled(memory, 0.72, t0 + 1);
    const [need] = memory.needs();
    expect(need).toMatchObject({ threadId: HUB_LOAD_THREAD, kind: "stuck", options: [] });
    expect(need.text).toMatch(/memory is 72% full \(since 12:00Z\).*clears by itself/);
    // Around the line it stays the same entry, so the phone isn't alerted again.
    sampled(memory, 0.68, t0 + 60_000);
    sampled(memory, 0.8, t0 + 120_000);
    expect(memory.needs().map((entry) => entry.id)).toEqual([need.id]);
    sampled(memory, 0.5, t0 + 180_000);
    expect(memory.needs()).toEqual([]);
  });

  it("doesn't count garbage: what the last major collection left is the most in use", () => {
    const memory = memoryMonitor({ limit: 1000 });
    memory.collected(300);
    expect(sampled(memory, 0.95, t0)).toBe(false);
    expect(memory.needs()).toEqual([]);
  });

  it("asks for a restart only when nearly all of it is really in use", () => {
    const memory = memoryMonitor({ limit: 1000, startedAt: t0 - RESTART_EVERY_MS });
    sampled(memory, 0.3, t0 - 1);
    memory.collected(840);
    expect(sampled(memory, 0.97, t0)).toBe(false);
    memory.collected(860);
    expect(sampled(memory, 0.97, t0 + 1)).toBe(true);
  });

  it("high again right after a restart: warns and stays up until half an hour has passed", () => {
    const memory = memoryMonitor({ limit: 1000, startedAt: t0 });
    sampled(memory, 0.3, t0 + 15_000);
    for (let at = t0 + 30_000; at < t0 + RESTART_EVERY_MS; at += 15_000)
      expect(sampled(memory, 0.95, at)).toBe(false);
    expect(memory.needs()).toHaveLength(1);
    expect(sampled(memory, 0.95, t0 + RESTART_EVERY_MS)).toBe(true);
  });

  it("full from the start, so a restart can't help: warns and never restarts", () => {
    const memory = memoryMonitor({ limit: 1000, startedAt: t0 });
    for (let at = t0; at <= t0 + 10 * RESTART_EVERY_MS; at += 60_000)
      expect(sampled(memory, 0.95, at)).toBe(false);
    expect(memory.needs()).toHaveLength(1);
  });
});

describe("the restart finishes the save in progress", () => {
  const response = () => {
    const res = new NodeEvents.EventEmitter();
    res.writeHead = (status) => void (res.status = status);
    res.end = (body) => void (res.body = body);
    return res;
  };
  const write = { method: "POST" };

  it("waits for its answer, then the store, and refuses new saves meanwhile; reads go on", async () => {
    const steps = [];
    const gate = restartGate({
      close: async () => void steps.push("store closed"),
      exit: (problem) => void steps.push(["exit", problem]),
    });
    const saving = response();
    expect(gate.enter(write, saving)).toBe(true);
    const left = gate.leave();
    const late = response();
    expect(gate.enter(write, late)).toBe(false);
    expect(late).toMatchObject({ status: 503, body: expect.stringContaining("nothing was saved") });
    expect(gate.enter({ method: "GET" }, response())).toBe(true);
    await Promise.resolve();
    expect(steps).toEqual([]);
    saving.emit("close");
    await left;
    expect(steps).toEqual(["store closed", ["exit", null]]);
  });

  it("a save that never ends doesn't keep the hub from restarting", async () => {
    let problem = null;
    const gate = restartGate({ close: () => {}, exit: (why) => void (problem = why), waitMs: 1 });
    gate.enter(write, response());
    await gate.leave();
    expect(problem).toBe("late");
  });
});
