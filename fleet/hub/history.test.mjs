import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { chatHistory, dayStart, historyRange, ownTime, readHistoryReport } from "./history.mjs";
import { historyCollector, historyStore, postgresHistory, sqliteHistory } from "./historyStore.mjs";

const THREAD = "thread:dev-0001";
const MACHINE = { environmentId: "env-1", machine: "ZBook" };
const days = (from, to) => historyRange(new URLSearchParams({ from, to }));
const run = (over = {}) => ({
  id: "run-1",
  threadId: THREAD,
  project: "cfevans/t3code",
  title: "Fleet: history",
  parentThreadId: null,
  startedBy: "person",
  startedAt: "2026-12-10T15:00:00.000Z",
  endedAt: "2026-12-10T16:00:00.000Z",
  status: "completed",
  provider: "claudeAgent",
  model: "opus",
  inputTokens: 100,
  cachedInputTokens: 80,
  cacheCreationTokens: 5,
  outputTokens: 10,
  reasoningTokens: 2,
  otherInputTokens: null,
  otherOutputTokens: null,
  ...over,
});
const rows = (runs, machine = MACHINE) => readHistoryReport({ ...machine, runs, moments: [] }).runs;
const moment = (at, project = "t3code", id = at) => ({ id, threadId: THREAD, project, at });

describe("what a machine may report", () => {
  it("keeps the known fields only, so text sent by mistake is never stored", () => {
    const report = readHistoryReport({
      ...MACHINE,
      runs: [run({ text: "SECRET", prompt: "SECRET", output: { tool: "SECRET" } })],
      moments: [{ ...moment("2026-12-10T15:00:00Z"), text: "SECRET" }],
    });
    expect(report.runs).toHaveLength(1);
    expect(report.moments[0]).toMatchObject({ kind: "moment", result: "wrote", repo: "t3code" });
    expect(JSON.stringify(report)).not.toContain("SECRET");
  });

  it("drops a row it can't store and refuses a body that isn't a report", () => {
    const report = readHistoryReport({
      ...MACHINE,
      runs: [run({ id: "" }), run({ startedAt: null }), run({ id: "x".repeat(2001) }), run()],
      moments: [moment("not a date")],
    });
    expect(report.runs.map((row) => row.run_id)).toEqual(["run-1"]);
    expect(report.moments).toEqual([]);
    expect(rows([run({ title: "a\0b", inputTokens: -1 })])[0]).toMatchObject({
      title: "ab",
      input_tokens: null,
    });
    expect(readHistoryReport({ runs: [], moments: [] })).toBeNull();
    expect(readHistoryReport({ ...MACHINE, runs: Array(501).fill(run()), moments: [] })).toBeNull();
  });
});

describe("Rigo's estimated time", () => {
  const at = (clock) => Date.parse(`2026-12-10T${clock}:00Z`);
  const all = { from: at("00:00"), to: at("23:59") };
  const of = (...moments) => moments.map(([clock, repo]) => ({ at: at(clock), repo }));

  it("adds the gaps between moments, leaving out those over 15 minutes", () => {
    const line = of(["10:00", "a"], ["10:10", "a"], ["10:25", "a"], ["10:41", "a"], ["10:45", "a"]);
    expect(ownTime(line, all).totalMs).toBe((10 + 15 + 4) * 60_000);
    expect(ownTime(of(["10:00", "a"]), all).totalMs).toBe(0);
    expect(ownTime([], all).totalMs).toBe(0);
  });

  it("counts moments across repos once: the repos add up to the total", () => {
    const line = of(["10:04", "b"], ["10:00", "a"], ["10:10", "a"], ["10:10", "b"]);
    const { totalMs, byRepo } = ownTime(line, all);
    expect(totalMs).toBe(10 * 60_000);
    expect([...byRepo.values()].reduce((sum, ms) => sum + ms, 0)).toBe(totalMs);
    expect(byRepo.get("b")).toBe(4 * 60_000);
  });

  it("splits a gap across the range's edge, so two ranges side by side add up", () => {
    const line = of(["11:55", "a"], ["12:05", "a"]);
    const before = ownTime(line, { from: at("00:00"), to: at("12:00") }).totalMs;
    const after = ownTime(line, { from: at("12:00"), to: at("23:00") }).totalMs;
    expect([before, after]).toEqual([5 * 60_000, 5 * 60_000]);
  });
});

describe("days", () => {
  it("begin at midnight in New York, through both clock changes", () => {
    const iso = (day, plus) => new Date(dayStart(day, plus)).toISOString();
    expect(iso("2026-12-17")).toBe("2026-12-17T05:00:00.000Z");
    expect(iso("2026-07-04")).toBe("2026-07-04T04:00:00.000Z");
    expect(iso("2026-03-08")).toBe("2026-03-08T05:00:00.000Z");
    expect(iso("2026-03-08", 1)).toBe("2026-03-09T04:00:00.000Z");
    expect(iso("2026-11-01", 1)).toBe("2026-11-02T05:00:00.000Z");
    expect(iso("2026-12-31", 1)).toBe("2027-01-01T05:00:00.000Z");
    expect(dayStart("2026-02-30")).toBeNull();
  });

  it("refuses a range that is missing, backwards or too long", () => {
    expect(days("2026-12-17", "2026-12-17").to - days("2026-12-17", "2026-12-17").from).toBe(
      24 * 60 * 60_000,
    );
    expect(days("2026-12-17", "2026-12-16").error).toMatch(/before/);
    expect(days("", "2026-12-16").error).toMatch(/days/);
    expect(days("2024-01-01", "2026-12-16").error).toMatch(/at most/);
  });
});

const done = (over = {}) => ({
  id: "item-a",
  number: 7,
  title: "Faster list",
  status: "done",
  updatedAt: "2026-12-10T18:00:00.000Z",
  comments: [
    { id: "t1", kind: "test", by: "agent", at: "2026-12-10T16:00:00.000Z", text: "SECRET" },
    {
      id: "r1",
      kind: "result",
      testId: "t1",
      by: "Rigo",
      outcome: "fail",
      at: "2026-12-10T16:30:00.000Z",
    },
    {
      id: "r2",
      kind: "result",
      testId: "t1",
      by: "Rigo",
      outcome: "pass",
      at: "2026-12-10T17:00:00.000Z",
      text: "SECRET",
    },
  ],
  ...over,
});
const chat = (over = {}) => ({ app: "Dev platform", items: [done()], ...over });

describe("what a chat's notes say happened", () => {
  it("finds finished and live items, test results, releases and what Rigo did, without text", () => {
    const { events, open } = chatHistory(
      THREAD,
      chat({
        items: [
          done({ deployedAt: "2026-12-11T15:00:00.000Z" }),
          { id: "item-b", number: 8, status: "agent" },
        ],
        batches: [
          {
            id: "d9-b",
            number: 9,
            status: "used",
            deploy: "d9",
            items: [7],
            usedAt: "2026-12-11T15:00:00.000Z",
          },
          {
            id: "d3-b",
            number: 3,
            status: "used",
            deploy: "d3",
            items: [2],
            usedAt: "2026-12-02T15:00:00.000Z",
          },
          { id: "w", number: 10, status: "withdrawn", deploy: null, items: [8] },
        ],
        deploys: [
          {
            id: "d9",
            number: 9,
            batch: "d9-b",
            status: "done",
            items: [7],
            requestedBy: "Rigo",
            requestedAt: "2026-12-11T14:00:00.000Z",
            finishedAt: "2026-12-11T15:00:00.000Z",
            summary: "SECRET",
          },
          {
            id: "d8",
            number: 8,
            status: "failed",
            items: [],
            finishedAt: "2026-12-11T13:00:00.000Z",
          },
          { id: "d10", number: 10, status: "running", items: [8] },
        ],
        activity: [
          {
            at: "2026-12-11T12:00:00.000Z",
            op: "answer",
            by: "Rigo",
            item: 8,
            what: "answered: SECRET",
          },
          { at: "2026-12-11T12:01:00.000Z", op: "comment", by: "agent", item: 8, what: "note" },
        ],
      }),
    );
    const named = Object.fromEntries(events.map((event) => [event.id, event]));
    expect(named["item:item-a"]).toMatchObject({
      result: "finished",
      number: 7,
      at: "2026-12-10T17:00:00.000Z",
    });
    expect(named["live:item-a"].at).toBe("2026-12-11T15:00:00.000Z");
    expect(named["test:item-a/r1"].result).toBe("fail");
    expect(named["test:item-a/r2"].result).toBe("pass");
    expect(named["release:d9"]).toMatchObject({ number: 9, items: [7], result: "done" });
    expect(named["release:d8"].result).toBe("failed");
    // Its deploy was trimmed from the notes; the batch still tells.
    expect(named["release:d3"]).toMatchObject({ number: 3, items: [2], result: "done" });
    expect(named["release:d10"]).toBeUndefined();
    expect(
      events
        .filter((e) => e.kind === "moment")
        .map((e) => e.result)
        .sort(),
    ).toEqual(["answered", "deployed", "tested", "tested"]);
    expect(open).toEqual(["item:item-b"]);
    expect(JSON.stringify(events)).not.toContain("SECRET");
  });

  it("an item closed as won't do isn't finished", () => {
    const { events, open } = chatHistory(THREAD, chat({ items: [done({ wontDo: true })] }));
    expect(events.some((event) => event.kind === "item")).toBe(false);
    expect(open).toEqual(["item:item-a"]);
  });
});

// SQLite always; Postgres through PGlite, the package the hub's npm install brings (as storeDrills).
const pglite = NodePath.join(
  import.meta.dirname,
  "node_modules/@electric-sql/pglite/dist/index.js",
);
const stores = [
  ["SQLite", () => sqliteHistory(":memory:")],
  ...(NodeFS.existsSync(pglite)
    ? [
        [
          "Postgres",
          async () => {
            const { PGlite } = await import(pglite);
            const db = new PGlite();
            const file = NodePath.join(import.meta.dirname, "migrations", "002_history.sql");
            const sql = NodeFS.readFileSync(file, "utf8");
            await db.exec(sql);
            await db.exec(sql);
            const query = ({ text, values }) => db.query(text, values);
            return { ...postgresHistory(() => ({ query })), close: () => void db.close() };
          },
        ],
      ]
    : []),
];

describe.each(stores)("the history in %s", (_name, open) => {
  let store;
  beforeEach(async () => {
    store = historyStore(await open());
  });
  afterEach(() => store.close());
  const apps = new Map([["t3code", "Dev platform"]]);
  const appOf = (repo) => (repo ? (apps.get(repo.split("/").pop()) ?? repo) : null);
  const report = (from, to = from) => store.report({ ...days(from, to), appOf });

  it("a resend changes nothing, and a running run becomes done in place", async () => {
    await store.saveRuns(rows([run({ endedAt: null, status: "running", inputTokens: null })]));
    let { totals } = await report("2026-12-10");
    expect(totals).toMatchObject({
      runs: 1,
      runsStillOpen: 1,
      runsWithoutTokens: 1,
      agentRunTimeSumMs: 0,
    });
    expect(totals.tokensByModel).toEqual({});
    await store.saveRuns(rows([run()]));
    await store.saveRuns(rows([run(), run()]));
    ({ totals } = await report("2026-12-10"));
    expect(totals).toMatchObject({ runs: 1, runsStillOpen: 0, agentRunTimeSumMs: 3_600_000 });
    expect(totals.tokensByModel.opus).toEqual({
      input: 100,
      cachedInput: 80,
      cacheCreation: 5,
      output: 10,
      reasoning: 2,
      otherInput: 0,
      otherOutput: 0,
    });
  });

  it("a late resend from while it ran doesn't reopen it, and another machine can't change it", async () => {
    await store.saveRuns(rows([run()]));
    await store.saveRuns(rows([run({ endedAt: null, status: "running", inputTokens: null })]));
    await store.saveRuns(
      rows([run({ endedAt: "2026-12-10T20:00:00Z" })], { environmentId: "env-2", machine: "Copy" }),
    );
    const { totals } = await report("2026-12-10");
    expect(totals).toMatchObject({ runs: 1, runsStillOpen: 0, agentRunTimeSumMs: 3_600_000 });
    expect(totals.tokensByModel.opus.input).toBe(100);
  });

  it("adds runs side by side, splits one over midnight, and never counts more than a day", async () => {
    await store.saveRuns(
      rows([
        run(),
        run({ id: "run-2", model: "gpt" }),
        // 23:30 to 00:30 in New York.
        run({ id: "run-3", startedAt: "2026-12-12T04:30:00Z", endedAt: "2026-12-12T05:30:00Z" }),
        run({ id: "run-4", startedAt: "2026-12-20T05:00:00Z", endedAt: "2026-12-29T05:00:00Z" }),
      ]),
    );
    expect((await report("2026-12-10")).totals).toMatchObject({
      runs: 2,
      agentRunTimeSumMs: 7_200_000,
    });
    expect((await report("2026-12-11")).totals).toMatchObject({
      runs: 1,
      agentRunTimeSumMs: 1_800_000,
    });
    expect((await report("2026-12-12")).totals).toMatchObject({
      runs: 0,
      agentRunTimeSumMs: 1_800_000,
    });
    expect((await report("2026-12-20", "2026-12-31")).totals.agentRunTimeSumMs).toBe(
      24 * 3_600_000,
    );
    expect((await report("2026-12-13")).repos).toEqual([]);
  });

  it("reports per repo by the hub's app name, with what the notes hold", async () => {
    const { events } = chatHistory(THREAD, chat());
    await store.saveEvents(events);
    await store.saveEvents(events);
    await store.saveRuns(rows([run(), run({ id: "run-2", project: null })]));
    await store.saveEvents(
      readHistoryReport({
        ...MACHINE,
        runs: [],
        moments: [moment("2026-12-10T16:35:00Z"), moment("2026-12-10T16:40:00Z", "precon")],
      }).moments,
    );
    const { repos, totals } = await report("2026-12-10");
    expect(repos.map(({ app }) => app)).toEqual(["Dev platform", "No project", "precon"]);
    expect(repos[0]).toMatchObject({
      runs: 1,
      itemsFinished: 1,
      tests: { passed: 1, failed: 1 },
      ownTimeEstimateMs: 5 * 60_000,
    });
    expect(totals.ownTimeEstimateMs).toBe(10 * 60_000);
    expect(totals.tests).toEqual({ passed: 1, failed: 1 });
  });

  it("an item counts on the day it first finished, not after it is reopened, then on its new day", async () => {
    const unchecked = done({ comments: [] });
    const finished = chatHistory(THREAD, chat({ items: [unchecked] })).events;
    await store.saveEvents(finished);
    // A later edit moves updatedAt, the only time such an item has.
    const edited = { ...unchecked, updatedAt: "2026-12-14T18:00:00.000Z" };
    await store.saveEvents(chatHistory(THREAD, chat({ items: [edited] })).events);
    expect((await report("2026-12-10")).totals.itemsFinished).toBe(1);
    expect((await report("2026-12-14")).totals.itemsFinished).toBe(0);
    await store.reopen(["item:item-a"]);
    expect((await report("2026-12-10", "2026-12-14")).totals.itemsFinished).toBe(0);
    await store.saveEvents(chatHistory(THREAD, chat({ items: [edited] })).events);
    expect((await report("2026-12-14")).totals.itemsFinished).toBe(1);
  });

  it("keeps a release after the notes drop it", async () => {
    let notes = {
      [THREAD]: chat({
        deploys: [
          { id: "d1", number: 1, status: "done", items: [7], finishedAt: "2026-12-10T19:00:00Z" },
        ],
      }),
    };
    const collector = historyCollector({ store, chats: () => notes, schedule: () => {} });
    await collector.flush();
    notes = { [THREAD]: chat({ deploys: [], items: [done({ status: "agent" })] }) };
    collector.changed([{ section: "workItems", key: THREAD }]);
    await collector.flush();
    const { totals } = await report("2026-12-10");
    expect(totals.releases).toEqual({ done: 1, failed: 0 });
    expect(totals.itemsFinished).toBe(0);
  });
});

describe("following the notes", () => {
  it("backfills every chat, then writes only what a save changed, and tries again after an outage", async () => {
    const notes = { [THREAD]: chat(), "thread:other-1": chat({ items: [] }) };
    const saved = [];
    let down = true;
    const later = [];
    const collector = historyCollector({
      store: {
        saveEvents: async (events) => {
          if (down) throw new Error("down");
          saved.push(events.map((event) => event.id));
        },
        reopen: async () => {},
      },
      chats: () => notes,
      schedule: (work, ms) => later.push({ work, ms }),
    });
    await collector.flush();
    expect(saved).toEqual([]);
    expect(later.at(-1).ms).toBe(5000);
    down = false;
    await collector.flush();
    expect(saved.flat()).toContain("item:item-a");
    saved.length = 0;
    notes[THREAD].items[0].comments.push({
      id: "r3",
      kind: "result",
      by: "agent",
      outcome: "pass",
      at: "2026-12-10T17:00:00.000Z",
    });
    collector.changed([
      { section: "backlog", key: "x" },
      { section: "workItems", key: THREAD },
    ]);
    await collector.flush();
    expect(saved).toEqual([["test:item-a/r3"]]);
  });
});
