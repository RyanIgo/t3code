import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Sqlite from "../persistence/Sqlite.ts";
import { historyBatch, historyStart, sendHistory } from "./FleetHubHistory.ts";

const START = "2026-12-10T15:00:00.000Z";
const END = "2026-12-10T16:00:00.000Z";

const seedChats = Effect.gen(function* () {
  yield* TestClock.setTime(Date.parse("2026-12-10T17:00:00.000Z"));
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO projection_projects ${sql.insert({
    project_id: "p1",
    title: "cfevans/t3code",
    workspace_root: "/repo",
    scripts_json: "[]",
    created_at: START,
    updated_at: START,
  })}`;
  const chat = (id: string, payload: object) =>
    sql`INSERT INTO orchestration_v2_projection_threads ${sql.insert({
      thread_id: id,
      project_id: "p1",
      title: `Chat ${id}`,
      default_provider: "claudeAgent",
      runtime_mode: "full-access",
      interaction_mode: "default",
      created_at: START,
      updated_at: START,
      payload_json: JSON.stringify(payload),
    })}`;
  yield* chat("dev", { lineage: { relationshipToParent: null, parentThreadId: null } });
  yield* chat("helper", { lineage: { relationshipToParent: "subagent", parentThreadId: "dev" } });
});

const addMessage = Effect.fn("addMessage")(function* (id: string, threadId: string, from: object) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO orchestration_v2_projection_messages ${sql.insert({
    message_id: id,
    thread_id: threadId,
    role: "user",
    streaming: 0,
    created_at: START,
    updated_at: START,
    payload_json: JSON.stringify({ ...from, text: "SECRET message" }),
  })}`;
});

const addRun = Effect.fn("addRun")(function* (
  id: string,
  ordinal: number,
  options: {
    readonly threadId?: string;
    readonly messageId?: string;
    readonly status?: string;
    readonly startedAt?: string | null;
    readonly completedAt?: string | null;
  } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const { threadId = "dev", status = "completed", startedAt = START, completedAt = END } = options;
  yield* sql`INSERT INTO orchestration_v2_projection_runs ${sql.insert({
    run_id: id,
    thread_id: threadId,
    ordinal,
    provider: "claudeAgent",
    status,
    requested_at: START,
    completed_at: completedAt,
    payload_json: JSON.stringify({
      startedAt,
      userMessageId: options.messageId ?? null,
      modelSelection: { model: "opus" },
    }),
  })}`;
});

const addTurn = Effect.fn("addTurn")(function* (runId: string, attempt: number, input: number) {
  const sql = yield* SqlClient.SqlClient;
  const id = `${runId}:${attempt}`;
  yield* sql`INSERT INTO orchestration_v2_projection_run_attempts ${sql.insert({
    attempt_id: id,
    thread_id: "dev",
    run_id: runId,
    attempt_ordinal: attempt,
    root_node_id: "n",
    provider: "claudeAgent",
    provider_thread_id: "pt",
    status: "completed",
    payload_json: "{}",
  })}`;
  yield* sql`INSERT INTO orchestration_v2_projection_provider_turns ${sql.insert({
    provider_turn_id: id,
    thread_id: "dev",
    provider_thread_id: "pt",
    node_id: "n",
    run_attempt_id: id,
    ordinal: input,
    status: "completed",
    payload_json: JSON.stringify({
      model: "opus-5",
      turnTokenUsage: { inputTokens: input, cachedInputTokens: 1, outputTokens: 2 },
    }),
  })}`;
});

it.effect("reads each run with its repo, helper's parent, starter and tokens, and no text", () =>
  Effect.gen(function* () {
    yield* seedChats;
    yield* addMessage("m-web", "dev", { createdBy: "user", creationSource: "web" });
    yield* addMessage("fleet-wake:1:message", "dev", {
      createdBy: "user",
      creationSource: "server",
    });
    yield* addMessage("m-schedule", "dev", {
      createdBy: "agent",
      creationSource: "mcp",
      scheduledTaskId: "s1",
    });
    yield* addMessage("m-agent", "helper", { createdBy: "agent", creationSource: "mcp" });
    yield* addRun("r-person", 1, { messageId: "m-web" });
    yield* addRun("r-hub", 2, { messageId: "fleet-wake:1:message" });
    yield* addRun("r-schedule", 3, { messageId: "m-schedule" });
    yield* addRun("r-helper", 1, { threadId: "helper", messageId: "m-agent" });
    yield* addRun("r-queued", 4, { status: "queued", startedAt: null, completedAt: null });
    // A retried run's attempts add up.
    yield* addTurn("r-person", 1, 100);
    yield* addTurn("r-person", 2, 50);

    const { runs, moments, more } = yield* historyBatch(historyStart);
    assert.isFalse(more);
    assert.deepEqual(
      runs.map((run) => [run.id, run.startedBy, run.parentThreadId]),
      [
        ["r-person", "person", null],
        ["r-hub", "hub", null],
        ["r-schedule", "schedule", null],
        ["r-helper", "agent", "dev"],
      ],
    );
    assert.deepInclude(runs[0], {
      project: "cfevans/t3code",
      title: "Chat dev",
      startedAt: START,
      endedAt: END,
      model: "opus-5",
      inputTokens: 150,
      cachedInputTokens: 2,
      outputTokens: 4,
      reasoningTokens: null,
    });
    assert.deepInclude(runs[1], { model: "opus", inputTokens: null });
    // Only what a person typed: not the hub's, a schedule's or an agent's message.
    assert.deepEqual(moments, [
      { id: "m-web", threadId: "dev", project: "cfevans/t3code", at: START },
    ]);
    assert.notInclude(JSON.stringify({ runs, moments }), "SECRET");
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("ends a run that was cut off at its last sign of life", () =>
  Effect.gen(function* () {
    yield* seedChats;
    const sql = yield* SqlClient.SqlClient;
    yield* addRun("r1", 1, { status: "cancelled", completedAt: "2026-12-14T12:00:00.000Z" });
    yield* sql`INSERT INTO orchestration_v2_projection_turn_items ${sql.insert({
      turn_item_id: "i1",
      thread_id: "dev",
      run_id: "r1",
      ordinal: 1,
      type: "assistant_message",
      status: "completed",
      updated_at: "2026-12-10T15:20:00.000Z",
      payload_json: "{}",
    })}`;
    const { runs } = yield* historyBatch(historyStart);
    assert.equal(runs[0]?.endedAt, "2026-12-10T15:20:00.000Z");
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("sends everything in small batches once, then only new and changed runs", () =>
  Effect.gen(function* () {
    yield* seedChats;
    const sql = yield* SqlClient.SqlClient;
    for (let n = 1; n <= 150; n += 1) yield* addRun(`old-${n}`, n);
    yield* addRun("going", 151, { status: "running", completedAt: null });

    const first = yield* historyBatch(historyStart);
    assert.equal(first.runs.length, 100);
    assert.isTrue(first.more);
    const second = yield* historyBatch(first.next);
    assert.equal(second.runs.length, 51);
    assert.isFalse(second.more);
    // The hub didn't take it: asking again from the same place gives the same batch.
    assert.deepEqual((yield* historyBatch(first.next)).runs, second.runs);

    // The first check after the backfill may repeat recent runs; then nothing is left to send.
    const settled = yield* historyBatch(second.next);
    assert.deepEqual((yield* historyBatch(settled.next)).runs, []);

    yield* TestClock.setTime(Date.parse("2026-12-10T18:00:00.000Z"));
    yield* sql`UPDATE orchestration_v2_projection_runs
      SET status = 'completed', completed_at = '2026-12-10T17:30:00.000Z' WHERE run_id = 'going'`;
    yield* addRun("new", 152, { status: "running", completedAt: null });
    yield* addMessage("m1", "dev", { createdBy: "user", creationSource: "mobile" });
    const third = yield* historyBatch(settled.next);
    assert.deepEqual(
      third.runs.map((run) => [run.id, run.status]),
      [
        ["going", "completed"],
        ["new", "running"],
      ],
    );
    assert.equal(third.moments.length, 1);
    assert.equal((yield* historyBatch(third.next)).moments.length, 0);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("counts a batch as sent only when the hub says it saved it", () =>
  Effect.gen(function* () {
    const answering = (status: number, body: string) =>
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, new Response(body, { status }))),
        ),
      );
    const send = sendHistory({
      hub: "http://hub.test",
      machineKey: "key",
      environmentId: "env",
      machine: "ZBook",
      runs: [],
      moments: [],
    });
    yield* send.pipe(Effect.provide(answering(200, '{"saved":0}')));
    // A hub that is down, one with the flag off, and an older one that answers with its web page.
    for (const hub of [
      answering(503, "{}"),
      answering(404, "not found"),
      answering(200, "<!doctype html>"),
    ])
      yield* send.pipe(Effect.provide(hub), Effect.flip);
  }),
);
