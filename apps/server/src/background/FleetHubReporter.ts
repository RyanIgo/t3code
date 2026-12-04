/**
 * Fleet fork: sends the fleet hub this machine's recent chats (shells, with what the chat said
 * stripped out) when they change, so the hub knows every chat's state with no browser open. Only
 * on machines with a hub address (T3_FLEET_HUB_URL or ~/.config/t3-fleet/hub-url).
 */
import * as NodeOS from "node:os";

import { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { forkParked } from "../serverActivation.ts";

const POLL = Duration.seconds(15);
const HEARTBEAT_MS = 2 * 60_000;
// Older chats are settled history the hub doesn't list.
const RECENT_MS = 14 * 24 * 60 * 60_000;

const ChatsReport = Schema.Struct({
  environmentId: Schema.String,
  machine: Schema.String,
  /** Each project's name: the hub matches apps by repo name. */
  projects: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
  threads: Schema.Array(OrchestrationV2ThreadShell),
  /** Why the last report failed, sent instead of the chats so the hub can say so. */
  error: Schema.optional(Schema.String),
});
const encodeReport = Schema.encodeSync(Schema.fromJsonString(ChatsReport));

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
    const last = yield* Ref.make({ body: "", at: 0 });
    yield* Effect.logInfo("fleet hub reporter on", { hub, machine });

    const reportOnce = Effect.fn("FleetHubReporter.reportOnce")(function* () {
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
      const body = encodeReport({ environmentId, machine, projects, threads });
      const previous = yield* Ref.get(last);
      if (body === previous.body && now - previous.at < HEARTBEAT_MS) return;
      yield* send(body);
      yield* Ref.set(last, { body, at: now });
    });
    const send = (body: string) =>
      http
        .execute(
          HttpClientRequest.post(`${hub}/fleet/chats`).pipe(
            HttpClientRequest.bodyText(body, "application/json"),
          ),
        )
        .pipe(Effect.timeout(Duration.seconds(10)));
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

    yield* forkParked(
      reportOnce().pipe(Effect.catchCause(reportFailure), Effect.repeat(Schedule.spaced(POLL))),
    );
  }),
).pipe(Layer.provide(FetchHttpClient.layer));
