/**
 * Fleet fork (#23): collects this machine's pending Work Items wakes from the fleet hub and posts
 * each into its chat as a queued message, so the agent hears Rigo's changes and Later's daily
 * pickup with no browser open. Same fixed ids on a retry, so a wake never posts twice.
 */
import { CommandId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import { hubOrigin } from "./FleetHubReporter.ts";
import { HUB_LOAD_FLAG, nextHubGap } from "./fleetHubBackoff.ts";
import { releaseFlagOn } from "./fleetReleaseFlags.ts";

const POLL = Duration.seconds(15);
// A burst of hub events is one check, at most one a second.
const MIN_GAP = Duration.seconds(1);
/**
 * The hub's events that can mean a wake is waiting: a notes save (where wakes live), a chat's
 * state changing (a merge wake waits for its dev thread to go idle), and (re)connecting.
 */
const WAKE_TOPICS = new Set(["hello", "desknotes", "status"]);

/** The event name on a server-sent events line (`event: status`), or null. */
export const eventName = (line: string): string | null => {
  const match = /^event:\s*(.+)$/.exec(line.trim());
  return match?.[1]?.trim() ?? null;
};
export const isWakeEvent = (line: string): boolean => {
  const name = eventName(line);
  return name !== null && WAKE_TOPICS.has(name);
};

const WakeJob = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  text: Schema.String,
  /** "steer" puts an expedited deploy into the running turn; anything else waits its turn. */
  mode: Schema.optional(Schema.String),
});
const WakeJobs = Schema.Struct({ jobs: Schema.Array(WakeJob) });
const encodeAck = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ ids: Schema.Array(Schema.String) })),
);

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const hub = yield* hubOrigin;
    if (hub === null) return;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
    const environmentId = yield* identity.getEnvironmentId;
    const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
    yield* Effect.logInfo("fleet hub wakes on", { hub });

    // A chat can move project (No project to a project) between the lookup and the send:
    // follow it, as scheduled tasks do. The same ids replay safely.
    const post = (
      job: typeof WakeJob.Type,
      threadId: ThreadId,
      projectId: ProjectId,
      retries: number,
    ): ReturnType<typeof threads.sendToThread> =>
      threads
        .sendToThread({
          projectId,
          commandId: CommandId.make(job.id),
          threadId,
          messageId: MessageId.make(`${job.id}:message`),
          text: job.text,
          attachments: [],
          mode: job.mode === "steer" ? "steer" : "queue",
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(
          Effect.catchTags({
            ThreadManagementThreadNotFoundError: (error) =>
              retries === 0
                ? Effect.fail(error)
                : threads.getThreadShell(threadId).pipe(
                    Effect.orElseSucceed(() => null),
                    Effect.flatMap((shell) =>
                      shell == null || shell.projectId === projectId
                        ? Effect.fail(error)
                        : post(job, threadId, shell.projectId, retries - 1),
                    ),
                  ),
          }),
        );

    // True when the wake is settled: posted, or its chat is gone (nothing to retry).
    const deliver = Effect.fn("FleetHubWake.deliver")(function* (job: typeof WakeJob.Type) {
      const threadId = ThreadId.make(job.threadId);
      const shell = yield* threads.getThreadShell(threadId);
      if (shell == null) return true;
      yield* post(job, threadId, shell.projectId, 2);
      return true;
    });
    const settle = (job: typeof WakeJob.Type) =>
      deliver(job).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("fleet hub wake not delivered", { id: job.id, cause }).pipe(
            Effect.as(false),
          ),
        ),
      );

    const collectOnce = Effect.fn("FleetHubWake.collectOnce")(function* () {
      const response = yield* http.execute(
        HttpClientRequest.get(`${hub}/fleet/wake`, { urlParams: { environmentId } }),
      );
      const { jobs } = yield* HttpClientResponse.schemaBodyJson(WakeJobs)(response);
      const settled: Array<string> = [];
      for (const job of jobs) if (yield* settle(job)) settled.push(job.id);
      if (settled.length === 0) return;
      yield* http.execute(
        HttpClientRequest.post(`${hub}/fleet/wake/ack`).pipe(
          HttpClientRequest.bodyText(encodeAck({ ids: settled }), "application/json"),
        ),
      );
    });

    const check = collectOnce().pipe(
      Effect.timeout(Duration.seconds(30)),
      Effect.catchCause((cause) => Effect.logDebug("fleet hub wake check failed", { cause })),
    );
    yield* forkParked(check.pipe(Effect.repeat(Schedule.spaced(POLL))));
    // Hold the hub's live event stream open and also check as soon as it says something
    // changed, so a wake lands in seconds. The 15-second check stays the fallback: an older hub, a dropped
    // stream or a refused one (retried, more slowly each time) still delivers.
    const nudge = yield* Queue.sliding<void>(1);
    const listen = http.execute(HttpClientRequest.get(`${hub}/fleet/events`)).pipe(
      Effect.flatMap((response) =>
        response.stream.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.filter(isWakeEvent),
          Stream.runForEach(() => Queue.offer(nudge, undefined)),
        ),
      ),
      Effect.andThen(Effect.fail("hub event stream ended" as const)),
    );
    yield* forkParked(
      listen.pipe(
        Effect.catchCause((cause) =>
          Effect.logDebug("fleet hub event stream dropped", { cause }).pipe(
            Effect.andThen(Effect.fail(cause)),
          ),
        ),
        Effect.retry(
          Schedule.exponential(Duration.seconds(2)).pipe(
            Schedule.modifyDelay(({ duration }) =>
              Effect.succeed(Duration.min(Duration.fromInputUnsafe(duration), Duration.minutes(1))),
            ),
          ),
        ),
        Effect.ignore,
      ),
    );
    // With the hub-load flag: a slow or failed check waits longer before the next nudge.
    const config = yield* ServerConfig.ServerConfig;
    const backoff = releaseFlagOn(HUB_LOAD_FLAG, config.devUrl !== undefined);
    const gap = yield* Ref.make(Duration.toMillis(MIN_GAP));
    const timedCheck = Effect.gen(function* () {
      const started = yield* Clock.currentTimeMillis;
      const ok = yield* collectOnce().pipe(
        Effect.timeout(Duration.seconds(30)),
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logDebug("fleet hub wake check failed", { cause }).pipe(Effect.as(false)),
        ),
      );
      const took = (yield* Clock.currentTimeMillis) - started;
      const next = yield* Ref.updateAndGet(gap, (previous) =>
        nextHubGap(previous, took, ok, Duration.toMillis(MIN_GAP)),
      );
      yield* Effect.sleep(Duration.millis(next));
    });
    yield* forkParked(
      Effect.forever(
        Queue.take(nudge).pipe(
          Effect.andThen(backoff ? timedCheck : check.pipe(Effect.andThen(Effect.sleep(MIN_GAP)))),
        ),
      ),
    );
  }),
).pipe(Layer.provide(FetchHttpClient.layer));
