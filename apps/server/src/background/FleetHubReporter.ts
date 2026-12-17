/**
 * Fleet fork: sends the fleet hub this machine's recent chats (shells, with what the chat said
 * stripped out) when they change, so the hub knows every chat's state with no browser open. Only
 * on machines with a hub address (T3_FLEET_HUB_URL or ~/.config/t3-fleet/hub-url).
 */
import * as NodeOS from "node:os";

import { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { ensureMachineKey } from "@t3tools/shared/fleetChatToken";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import { nextHubGap } from "./fleetHubBackoff.ts";
import { FLEET_ASK_SETTLES_FLAG, releaseFlagOn } from "./fleetReleaseFlags.ts";

const POLL = Duration.seconds(15);
const HEARTBEAT_MS = 2 * 60_000;
// A burst of chat events (a streaming reply) is at most one report a second.
const MIN_GAP = Duration.seconds(1);
// Older chats are settled history the hub doesn't list.
const RECENT_MS = 14 * 24 * 60 * 60_000;
const MAX_DELETED = 500;

const ChatsReport = Schema.Struct({
  environmentId: Schema.String,
  machine: Schema.String,
  /** Each project's name: the hub matches apps by repo name. */
  projects: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
  threads: Schema.Array(OrchestrationV2ThreadShell),
  /** Chats deleted lately: the hub takes their open questions down only on this word. */
  deletedThreads: Schema.optional(Schema.Array(Schema.String)),
  /** Why the last report failed, sent instead of the chats so the hub can say so. */
  error: Schema.optional(Schema.String),
});
const encodeReport = Schema.encodeSync(Schema.fromJsonString(ChatsReport));

/** The chats deleted since `since`, newest first. Their rows stay behind as tombstones. */
export const deletedThreadsSince = Effect.fn("FleetHubReporter.deletedThreadsSince")(function* (
  since: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly thread_id: string }>`
    SELECT thread_id
    FROM orchestration_v2_projection_threads
    WHERE deleted_at >= ${DateTime.formatIso(DateTime.makeUnsafe(since))}
    ORDER BY deleted_at DESC, thread_id
    LIMIT ${MAX_DELETED}
  `;
  return rows.map((row) => row.thread_id);
});

/**
 * What a chat's state on the hub depends on (working, waiting on Rigo, done, its name).
 * A change here is reported at once; anything else (a streaming reply moving updatedAt) waits for
 * the 15-second check, so a busy chat doesn't resend the whole report every second.
 */
export function chatStateKey(
  threads: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly status: unknown;
    readonly activityRunStatus?: unknown;
    readonly blockedOnThreadWait?: boolean | undefined;
    readonly pendingRuntimeRequest: unknown;
    readonly latestRunStartedAt?: { readonly epochMilliseconds: number } | null | undefined;
    readonly latestRunCompletedAt?: { readonly epochMilliseconds: number } | null | undefined;
    readonly archivedAt?: unknown;
  }>,
): string {
  return JSON.stringify(
    threads.map((thread) => [
      thread.id,
      thread.title,
      thread.status,
      thread.activityRunStatus ?? null,
      thread.blockedOnThreadWait ?? null,
      thread.pendingRuntimeRequest === null ? 0 : 1,
      thread.latestRunStartedAt?.epochMilliseconds ?? null,
      thread.latestRunCompletedAt?.epochMilliseconds ?? null,
      thread.archivedAt == null ? 0 : 1,
    ]),
  );
}

/** The fleet hub's address on this machine, or null when it has none. */
export const hubOrigin = Effect.gen(function* () {
  const fromEnv = yield* Config.String("T3_FLEET_HUB_URL").pipe(Config.option);
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const configured = Option.isSome(fromEnv)
    ? fromEnv.value
    : yield* fileSystem.readFileString(
        path.join(NodeOS.homedir(), ".config", "t3-fleet", "hub-url"),
      );
  const trimmed = configured.trim();
  return trimmed === "" ? null : new URL(trimmed).origin;
}).pipe(Effect.orElseSucceed(() => null));

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const hub = yield* hubOrigin;
    if (hub === null) return;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const projectStore = yield* ProjectStore.ProjectStoreV2;
    const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
    const environmentId = yield* identity.getEnvironmentId;
    const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
    const machine = NodeOS.hostname();
    const sql = yield* SqlClient.SqlClient;
    const { devUrl } = yield* ServerConfig.ServerConfig;
    const tellsDeleted = releaseFlagOn(FLEET_ASK_SETTLES_FLAG, devUrl !== undefined);
    // #88: this machine's own hub key, made once if the install didn't; it proves the machine's
    // chat reports, and chats' tokens are derived from it. Never logged.
    const machineKey = yield* Effect.sync(() => {
      try {
        return ensureMachineKey();
      } catch {
        return null;
      }
    });
    if (machineKey === null)
      yield* Effect.logWarning("fleet machine key unavailable; reporting without it");
    const last = yield* Ref.make({ body: "", at: 0, state: "" });
    const sendFailed = yield* Ref.make(false);
    yield* Effect.logInfo("fleet hub reporter on", { hub, machine });

    // `onChange`: only send when a chat's state changed; the regular check sends any change.
    const reportOnce = Effect.fn("FleetHubReporter.reportOnce")(function* (onChange = false) {
      const now = yield* Clock.currentTimeMillis;
      const snapshot = yield* projections
        .getShellSnapshot({ location: "active" })
        .pipe(NodeSqliteClient.readOnly);
      const threads = snapshot.threads
        .filter((thread) => thread.updatedAt.epochMilliseconds >= now - RECENT_MS)
        .map((thread) => ({ ...thread, latestVisibleMessage: null, goal: null }));
      const projects = (yield* projectStore.listShells()).map((project) => ({
        id: project.id,
        title: project.title,
      }));
      const state = chatStateKey(threads);
      const previous = yield* Ref.get(last);
      if (onChange && state === previous.state) return;
      const deletedThreads = tellsDeleted
        ? yield* deletedThreadsSince(now - RECENT_MS).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            NodeSqliteClient.readOnly,
          )
        : undefined;
      const body = encodeReport({
        environmentId,
        machine,
        projects,
        threads,
        ...(deletedThreads === undefined ? {} : { deletedThreads }),
      });
      if (body === previous.body && now - previous.at < HEARTBEAT_MS) return;
      yield* send(body);
      yield* Ref.set(last, { body, at: now, state });
    });
    const send = (body: string) =>
      http
        .execute(
          HttpClientRequest.post(`${hub}/fleet/chats`).pipe(
            HttpClientRequest.bodyText(body, "application/json"),
            machineKey === null ? (request) => request : HttpClientRequest.bearerToken(machineKey),
          ),
        )
        .pipe(
          Effect.timeout(Duration.seconds(10)),
          Effect.tapCause(() => Ref.set(sendFailed, true)),
        );
    // A report that can't be built still tells the hub why, so a broken machine isn't silent.
    const reportFailure = (cause: Cause.Cause<unknown>) =>
      Effect.logWarning("fleet hub report failed", { cause }).pipe(
        Effect.andThen(
          send(
            encodeReport({
              environmentId,
              machine,
              projects: [],
              threads: [],
              error: Cause.pretty(cause).slice(0, 2000),
            }),
          ),
        ),
        Effect.catchCause(() => Effect.void),
      );

    // A report the hub didn't answer in time isn't followed by a second (failure) report, and
    // change-driven reports wait longer while the hub is slow.
    const report = (onChange = false) =>
      Ref.set(sendFailed, false).pipe(
        Effect.andThen(reportOnce(onChange)),
        Effect.as(true),
        Effect.catchCause((cause) =>
          Ref.get(sendFailed).pipe(
            Effect.flatMap((unanswered) =>
              unanswered
                ? Effect.logDebug("fleet hub didn't answer the report", { cause })
                : reportFailure(cause),
            ),
            Effect.as(false),
          ),
        ),
      );
    const gap = yield* Ref.make(Duration.toMillis(MIN_GAP));
    const reportThenWait = Effect.gen(function* () {
      const started = yield* Clock.currentTimeMillis;
      const ok = yield* report(true);
      const took = (yield* Clock.currentTimeMillis) - started;
      const next = yield* Ref.updateAndGet(gap, (previous) =>
        nextHubGap(previous, took, ok, Duration.toMillis(MIN_GAP)),
      );
      yield* Effect.sleep(Duration.millis(next));
    });
    // The regular check: any change, and the 2-minute heartbeat.
    yield* forkParked(report().pipe(Effect.repeat(Schedule.spaced(POLL))));
    // Also report as soon as a chat's state changes, at most once a second.
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const changed = yield* Queue.sliding<void>(1);
    yield* forkParked(
      threads.streamDomainEvents.pipe(
        Stream.runForEach(() => Queue.offer(changed, undefined)),
        Effect.catchCause((cause) => Effect.logDebug("fleet hub chat events ended", { cause })),
        Effect.repeat(Schedule.spaced(POLL)),
      ),
    );
    yield* forkParked(Effect.forever(Queue.take(changed).pipe(Effect.andThen(reportThenWait))));
  }),
).pipe(Layer.provide(FetchHttpClient.layer));
