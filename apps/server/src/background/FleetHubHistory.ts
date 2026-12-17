/**
 * Fleet fork: sends the fleet hub this machine's agent runs and when its owner typed in a chat, for
 * the progress reports. Never what was said: no query here reads a message's text. Everything goes
 * once per start in small batches, then only changes; the hub upserts, so a resend is harmless.
 */
import * as NodeOS from "node:os";

import { ensureMachineKey } from "@t3tools/shared/fleetChatToken";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { forkParked } from "../serverActivation.ts";
import { hubOrigin } from "./FleetHubReporter.ts";
import { nextHubGap } from "./fleetHubBackoff.ts";
import { releaseFlagOn } from "./fleetReleaseFlags.ts";

const HISTORY_FLAG = "3dcde989e8f9";
const POLL_MS = 60_000;
const BATCH_GAP_MS = 1000;
const RUNS_PER_BATCH = 100;
const MOMENTS_PER_BATCH = 200;
// A run's token counts can land a little after it ends, so each check looks back this far.
const LOOK_BACK_MS = 10 * 60_000;

const NullableString = Schema.NullOr(Schema.String);
const NullableNumber = Schema.NullOr(Schema.Number);
const HistoryRun = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  project: NullableString,
  title: NullableString,
  parentThreadId: NullableString,
  startedBy: Schema.Literals(["person", "agent", "schedule", "hub", "other"]),
  startedAt: Schema.String,
  endedAt: NullableString,
  status: Schema.String,
  provider: Schema.String,
  model: NullableString,
  inputTokens: NullableNumber,
  cachedInputTokens: NullableNumber,
  cacheCreationTokens: NullableNumber,
  outputTokens: NullableNumber,
  reasoningTokens: NullableNumber,
  otherInputTokens: NullableNumber,
  otherOutputTokens: NullableNumber,
});
type HistoryRun = typeof HistoryRun.Type;
const encodeRun = Schema.encodeSync(Schema.fromJsonString(HistoryRun));
const HistoryMoment = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  project: NullableString,
  at: Schema.String,
});
const encodeReport = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      environmentId: Schema.String,
      machine: Schema.String,
      runs: Schema.Array(HistoryRun),
      moments: Schema.Array(HistoryMoment),
    }),
  ),
);
/** An older hub answers an unknown address with its web page, so only this counts as taken. */
const Saved = Schema.Struct({ saved: Schema.Number });

interface RunRecord extends Omit<HistoryRun, "startedBy"> {
  readonly cursor: number;
  readonly messageId: string | null;
  readonly createdBy: string | null;
  readonly creationSource: string | null;
  readonly scheduledTaskId: string | null;
}

/** Hub wakes are posted as the user's (FleetHubWake), so only their id tells them apart. */
function startedBy(run: RunRecord): HistoryRun["startedBy"] {
  if (run.scheduledTaskId !== null) return "schedule";
  if (run.messageId?.startsWith("fleet-wake:") === true) return "hub";
  if (run.createdBy === "agent") return "agent";
  return run.createdBy === "user" &&
    (run.creationSource === "web" || run.creationSource === "mobile")
    ? "person"
    : "other";
}

/** Where a pass over the history stands. */
export interface HistoryPosition {
  /** Null on the first pass: every run. After it, runs still going or ended since. */
  readonly since: number | null;
  readonly startedAt: number | null;
  readonly runCursor: number;
  readonly messageCursor: number;
  /** The runs sent in the current window, as sent, so an unchanged one isn't sent again. */
  readonly sent: ReadonlyMap<string, string>;
  readonly seen: ReadonlyMap<string, string>;
}
export const historyStart: HistoryPosition = {
  since: null,
  startedAt: null,
  runCursor: 0,
  messageCursor: 0,
  sent: new Map(),
  seen: new Map(),
};

/**
 * The runs after `cursor`, oldest row first. A run that never started isn't work and is left out
 * until it does. One cut off (T3 stopped, the machine slept) is only marked ended when T3 next
 * starts, so it ends at its last sign of life instead.
 */
const runsPage = Effect.fn("FleetHubHistory.runsPage")(function* (
  since: number | null,
  cursor: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const window =
    since === null
      ? sql``
      : sql`AND (
          run.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')
          OR run.completed_at >= ${DateTime.formatIso(DateTime.makeUnsafe(since))}
        )`;
  return yield* sql<RunRecord>`
    SELECT
      run.rowid AS "cursor",
      run.run_id AS "id",
      run.thread_id AS "threadId",
      project.title AS "project",
      thread.title AS "title",
      CASE WHEN json_extract(thread.payload_json, '$.lineage.relationshipToParent') = 'subagent'
        THEN json_extract(thread.payload_json, '$.lineage.parentThreadId') END AS "parentThreadId",
      json_extract(run.payload_json, '$.startedAt') AS "startedAt",
      CASE WHEN run.status = 'completed' THEN run.completed_at
        ELSE min(run.completed_at, coalesce((
          SELECT max(item.updated_at) FROM orchestration_v2_projection_turn_items AS item
          WHERE item.run_id = run.run_id
        ), run.completed_at)) END AS "endedAt",
      run.status AS "status",
      run.provider AS "provider",
      coalesce(
        max(json_extract(turn.payload_json, '$.model')),
        json_extract(run.payload_json, '$.modelSelection.model')
      ) AS "model",
      sum(json_extract(turn.payload_json, '$.turnTokenUsage.inputTokens')) AS "inputTokens",
      sum(json_extract(turn.payload_json, '$.turnTokenUsage.cachedInputTokens')) AS "cachedInputTokens",
      sum(json_extract(turn.payload_json, '$.turnTokenUsage.cacheCreationTokens')) AS "cacheCreationTokens",
      sum(json_extract(turn.payload_json, '$.turnTokenUsage.outputTokens')) AS "outputTokens",
      sum(json_extract(turn.payload_json, '$.turnTokenUsage.reasoningTokens')) AS "reasoningTokens",
      sum(json_extract(turn.payload_json, '$.turnTokenUsage.otherUsage.inputTokens')) AS "otherInputTokens",
      sum(json_extract(turn.payload_json, '$.turnTokenUsage.otherUsage.outputTokens')) AS "otherOutputTokens",
      message.message_id AS "messageId",
      json_extract(message.payload_json, '$.createdBy') AS "createdBy",
      json_extract(message.payload_json, '$.creationSource') AS "creationSource",
      json_extract(message.payload_json, '$.scheduledTaskId') AS "scheduledTaskId"
    FROM (
      SELECT run.rowid, run.* FROM orchestration_v2_projection_runs AS run
      WHERE run.rowid > ${cursor}
        AND json_extract(run.payload_json, '$.startedAt') IS NOT NULL
        ${window}
      ORDER BY run.rowid
      LIMIT ${RUNS_PER_BATCH}
    ) AS run
    LEFT JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = run.thread_id
    LEFT JOIN projection_projects AS project ON project.project_id = thread.project_id
    LEFT JOIN orchestration_v2_projection_messages AS message
      ON message.message_id = json_extract(run.payload_json, '$.userMessageId')
    LEFT JOIN orchestration_v2_projection_run_attempts AS attempt ON attempt.run_id = run.run_id
    LEFT JOIN orchestration_v2_projection_provider_turns AS turn
      ON turn.run_attempt_id = attempt.attempt_id
    GROUP BY run.rowid
    ORDER BY run.rowid
  `;
});

/** When the owner typed a message, after `cursor`: not one an agent, a schedule or the hub sent. */
const momentsPage = Effect.fn("FleetHubHistory.momentsPage")(function* (cursor: number) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<typeof HistoryMoment.Type & { readonly cursor: number }>`
    SELECT
      message.rowid AS "cursor",
      message.message_id AS "id",
      message.thread_id AS "threadId",
      project.title AS "project",
      message.created_at AS "at"
    FROM orchestration_v2_projection_messages AS message
    LEFT JOIN orchestration_v2_projection_threads AS thread
      ON thread.thread_id = message.thread_id
    LEFT JOIN projection_projects AS project ON project.project_id = thread.project_id
    WHERE message.rowid > ${cursor}
      AND message.role = 'user'
      AND json_extract(message.payload_json, '$.createdBy') = 'user'
      AND json_extract(message.payload_json, '$.creationSource') IN ('web', 'mobile')
      AND json_extract(message.payload_json, '$.scheduledTaskId') IS NULL
      AND json_extract(message.payload_json, '$.senderThreadId') IS NULL
    ORDER BY message.rowid
    LIMIT ${MOMENTS_PER_BATCH}
  `;
});

/** The next batch to send from `at`, and the position once it has been taken. */
export const historyBatch = Effect.fn("FleetHubHistory.historyBatch")(function* (
  at: HistoryPosition,
) {
  const startedAt = at.startedAt ?? (yield* Clock.currentTimeMillis);
  const [records, typed] = yield* Effect.all([
    runsPage(at.since, at.runCursor),
    momentsPage(at.messageCursor),
  ]).pipe(NodeSqliteClient.readOnly);
  const seen = new Map(at.seen);
  const runs: Array<HistoryRun> = [];
  for (const record of records) {
    const { cursor: _, messageId: _m, createdBy: _c, creationSource: _s, ...rest } = record;
    const { scheduledTaskId: _t, ...run } = rest;
    const sent = { ...run, startedBy: startedBy(record) };
    const key = encodeRun(sent);
    seen.set(run.id, key);
    if (at.sent.get(run.id) !== key) runs.push(sent);
  }
  const moments = typed.map(({ cursor: _, ...moment }) => moment);
  const messageCursor = typed.at(-1)?.cursor ?? at.messageCursor;
  const more = records.length === RUNS_PER_BATCH || typed.length === MOMENTS_PER_BATCH;
  const next: HistoryPosition = more
    ? {
        ...at,
        startedAt,
        runCursor: records.at(-1)?.cursor ?? at.runCursor,
        messageCursor,
        seen,
      }
    : {
        since: startedAt - LOOK_BACK_MS,
        startedAt: null,
        runCursor: 0,
        messageCursor,
        sent: seen,
        seen: new Map(),
      };
  return { runs, moments, more, next };
});

/** Posts one batch to the hub; fails unless the hub says it saved it. */
export const sendHistory = Effect.fn("FleetHubHistory.sendHistory")(function* (input: {
  readonly hub: string;
  readonly machineKey: string;
  readonly environmentId: string;
  readonly machine: string;
  readonly runs: ReadonlyArray<HistoryRun>;
  readonly moments: ReadonlyArray<typeof HistoryMoment.Type>;
}) {
  const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
  const { environmentId, machine, runs, moments } = input;
  yield* http
    .execute(
      HttpClientRequest.post(`${input.hub}/fleet/history`).pipe(
        HttpClientRequest.bodyText(
          encodeReport({ environmentId, machine, runs, moments }),
          "application/json",
        ),
        HttpClientRequest.bearerToken(input.machineKey),
      ),
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(Saved)),
      Effect.timeout(Duration.seconds(20)),
    );
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const { devUrl } = yield* ServerConfig.ServerConfig;
    const devBuild = devUrl !== undefined;
    if (!releaseFlagOn(HISTORY_FLAG, devBuild)) return;
    // A dev server works on a copy of a real database: its test runs go only to a hub named for it.
    const named = yield* Config.String("T3_FLEET_HUB_URL").pipe(Config.option);
    if (devBuild && Option.isNone(named)) return;
    const hub = yield* hubOrigin;
    if (hub === null) return;
    const machineKey = yield* Effect.sync(() => {
      try {
        return ensureMachineKey();
      } catch {
        return null;
      }
    });
    if (machineKey === null) return;
    const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
    const environmentId = yield* identity.getEnvironmentId;
    const machine = NodeOS.hostname();

    const step = Effect.fn("FleetHubHistory.step")(function* (at: HistoryPosition) {
      const { runs, moments, more, next } = yield* historyBatch(at);
      if (runs.length + moments.length > 0)
        yield* sendHistory({ hub, machineKey, environmentId, machine, runs, moments });
      return { next, more, ok: true };
    });
    const loop = Effect.gen(function* () {
      let at = historyStart;
      let gap = BATCH_GAP_MS;
      while (true) {
        const started = yield* Clock.currentTimeMillis;
        const result = yield* step(at).pipe(
          // A hub that is down or doesn't know the route yet: the same batch again, more slowly.
          Effect.catchCause((cause) =>
            Effect.logDebug("fleet hub didn't take the history", { cause }).pipe(
              Effect.as({ next: at, more: true, ok: false }),
            ),
          ),
        );
        at = result.next;
        const took = (yield* Clock.currentTimeMillis) - started;
        gap = nextHubGap(gap, took, result.ok, result.more ? BATCH_GAP_MS : POLL_MS);
        yield* Effect.sleep(Duration.millis(gap));
      }
    });
    yield* forkParked(loop);
  }),
).pipe(Layer.provide(FetchHttpClient.layer));
