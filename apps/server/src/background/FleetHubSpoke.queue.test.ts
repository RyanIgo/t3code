import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  type OrchestrationV2Command,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";

import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { spokeFrom } from "./FleetHubSpoke.ts";

const instanceId = ProviderInstanceId.make("codex");
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process is needed to queue a message"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
// Without the worker a started run stays active, so the chat reads as busy.
const layerTest = ProviderReplayHarness.layerWithRegistry(
  { name: "fleet-hub-spoke-queue" },
  ProviderAdapterRegistry.layerFromAdapters([adapter]),
  { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
);

it.layer(layerTest)("a typed word in a busy chat", (it) => {
  it.effect.each(["approved", "deploy"])(
    "%s counts only when the agent got it at once, never queued, edited or sent later",
    (text) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const threadId = ThreadId.make(`thread:${text}`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`create:${text}`),
          threadId,
          projectId: ProjectId.make("project:spoke"),
          title: "Chat",
          modelSelection: { instanceId, model: "gpt-5" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        });
        const said = (command: OrchestrationV2Command) =>
          orchestrator.dispatch(command).pipe(
            Effect.map(({ storedEvents }) => ({
              spoke: spokeFrom(command, storedEvents, { subject: "one-time-token" }),
              storedEvents,
            })),
          );
        const type = (id: string, deliveryIntent?: "auto") =>
          said({
            type: "message.dispatch",
            commandId: CommandId.make(`${text}:${id}`),
            threadId,
            messageId: MessageId.make(`${text}:${id}`),
            text,
            attachments: [],
            createdBy: "user",
            creationSource: "web",
            typedAt: "2026-12-17T10:00:00.000Z",
            dispatchMode: { type: "start_immediately" },
            ...(deliveryIntent === undefined ? {} : { deliveryIntent }),
          });
        const started = yield* type("idle", "auto");
        assert.equal(started.spoke?.kind === "message" && started.spoke.sentAs, "turn_start");

        // Asked to start at once, but the chat is busy: the server queues it.
        const queued = yield* type("busy");
        const run = queued.storedEvents.flatMap(({ event }) =>
          event.type === "run.created" ? [event.payload] : [],
        )[0];
        assert.equal(run?.status, "queued");
        assert.isNull(queued.spoke);
        assert.isNull((yield* type("busy-auto", "auto")).spoke);

        const runId = run!.id;
        const edited = yield* said({
          type: "queued-run.edit",
          commandId: CommandId.make(`${text}:edit`),
          threadId,
          runId,
          text,
        });
        assert.isNull(edited.spoke);
      }),
  );
});
