/**
 * Fleet fork: tells the fleet hub what the hub owner did in a chat from their own T3 window: a
 * question pop-up they answered, or a short message that may be a typed "approved". Only ws.ts
 * calls it, for commands a paired client sent; agents, scheduled tasks and hub wakes reach the
 * orchestrator another way and never come here. The hub decides what any of it counts for.
 */
import type { OrchestrationV2Command, OrchestrationV2StoredEvent } from "@t3tools/contracts";
import { ensureMachineKey } from "@t3tools/shared/fleetChatToken";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { forkParked } from "../serverActivation.ts";
import { hubOrigin } from "./FleetHubReporter.ts";
import { FLEET_ASK_SETTLES_FLAG, releaseFlagOn } from "./fleetReleaseFlags.ts";

// The hub reads only a plain "approved"; anything longer can't be one and stays on this machine.
const MAX_TYPED = 40;

/** How a message that went to the agent at once joined the chat. Anything else waited. */
const SENT_AS = ["turn_start", "steer"] as const;
type SentAs = (typeof SENT_AS)[number];

export type Spoke =
  | {
      readonly kind: "message";
      readonly threadId: string;
      readonly id: string;
      readonly text: string;
      /** When Send was pressed: a phone that was offline delivers it long after. */
      readonly typedAt: number;
      readonly sentAs: SentAs;
    }
  | {
      readonly kind: "popup";
      readonly threadId: string;
      readonly id: string;
      readonly questions: ReadonlyArray<{ readonly question: string; readonly answer: string }>;
    };

// Every field a plainly typed message may carry. Any other one set (a guest's message, a sender
// thread, a schedule, quoted context, one added later) means it isn't just what they typed.
const TYPED_FIELDS: ReadonlySet<string> = new Set([
  "type",
  "commandId",
  "threadId",
  "messageId",
  "text",
  "attachments",
  "createdBy",
  "creationSource",
  "titleSeed",
  "modelSelection",
  "dispatchMode",
  "deliveryIntent",
  "freshContext",
  "typedAt",
]);

const INTENTS: ReadonlySet<string | undefined> = new Set([undefined, "auto", "steer", "restart"]);

const CLIENTS: ReadonlySet<string> = new Set(["web", "mobile"]);

const answerText = (answer: unknown): string =>
  typeof answer === "string"
    ? answer
    : Array.isArray(answer)
      ? answer.filter((entry) => typeof entry === "string").join(", ")
      : "";

/**
 * How the message was taken, or null when it waits in the queue. The events say it, not just the
 * request: "start now" in a busy chat can still queue, and a later promotion or edit is another
 * command, which never comes through here as a message.
 */
function sentAs(
  command: Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>,
  storedEvents: ReadonlyArray<Pick<OrchestrationV2StoredEvent, "event">>,
): SentAs | null {
  if (command.dispatchMode.type !== "start_immediately" || !INTENTS.has(command.deliveryIntent))
    return null;
  const intents = storedEvents.flatMap(({ event }) =>
    event.type === "turn-item.updated" &&
    event.payload.type === "user_message" &&
    event.payload.messageId === command.messageId
      ? [event.payload.inputIntent]
      : [],
  );
  const [first] = intents;
  const known = SENT_AS.find((intent) => intent === first);
  return known !== undefined && intents.every((intent) => intent === known) ? known : null;
}

/** What a client's accepted command says they did, or null when there is nothing to report. */
export function spokeFrom(
  command: OrchestrationV2Command,
  storedEvents: ReadonlyArray<Pick<OrchestrationV2StoredEvent, "event">>,
  session: { readonly subject: string },
): Spoke | null {
  // The dev credential agents use to test the app is nobody's own window.
  if (session.subject.startsWith("reusable-dev-token")) return null;
  if (command.type === "message.dispatch") {
    if (!CLIENTS.has(command.creationSource) || command.attachments.length > 0) return null;
    if (command.text.trim() === "" || command.text.length > MAX_TYPED) return null;
    const fields = Object.entries(command).filter(([, value]) => value !== undefined);
    if (!fields.every(([field]) => TYPED_FIELDS.has(field))) return null;
    // Only a chat's own composer says when it was typed; an app's or a page's message doesn't.
    const typedAt = Date.parse(command.typedAt ?? "");
    const sent = sentAs(command, storedEvents);
    if (Number.isNaN(typedAt) || sent === null) return null;
    return {
      kind: "message",
      threadId: command.threadId,
      id: command.messageId,
      text: command.text,
      typedAt,
      sentAs: sent,
    };
  }
  if (command.type !== "runtime-request.respond" || command.decision === "cancel") return null;
  for (const { event } of storedEvents) {
    if (event.type !== "turn-item.updated" || event.payload.type !== "user_input_request") continue;
    const given = event.payload.questionAnswer;
    if (event.payload.requestId !== command.requestId || given === undefined) continue;
    const questions = event.payload.questions
      .map(({ id, question }) => ({ question, answer: answerText(given.answers[id]) }))
      .filter(({ answer }) => answer.trim() !== "");
    return questions.length === 0
      ? null
      : { kind: "popup", threadId: command.threadId, id: command.requestId, questions };
  }
  return null;
}

const Report = Schema.Struct({
  environmentId: Schema.String,
  threadId: Schema.String,
  id: Schema.String,
  kind: Schema.Literals(["message", "popup"]),
  /** When it was typed or reached this server, whichever is earlier, and how long ago that was when sent: clocks may differ. */
  at: Schema.String,
  ageMs: Schema.Number,
  text: Schema.optional(Schema.String),
  sentAs: Schema.optional(Schema.Literals(SENT_AS)),
  questions: Schema.optional(
    Schema.Array(Schema.Struct({ question: Schema.String, answer: Schema.String })),
  ),
});
const encodeReport = Schema.encodeSync(Schema.fromJsonString(Report));

export class FleetHubSpoke extends Context.Service<
  FleetHubSpoke,
  { readonly tell: (spoke: Spoke) => Effect.Effect<void> }
>()("t3/background/FleetHubSpoke") {}

const tellNobody = Effect.fn("FleetHubSpoke.tell")((_spoke: Spoke) => Effect.void);

export const layer = Layer.effect(
  FleetHubSpoke,
  Effect.gen(function* () {
    const hub = yield* hubOrigin;
    const { devUrl } = yield* ServerConfig.ServerConfig;
    const off = { tell: tellNobody };
    if (hub === null || !releaseFlagOn(FLEET_ASK_SETTLES_FLAG, devUrl !== undefined)) return off;
    const machineKey = yield* Effect.sync(() => {
      try {
        return ensureMachineKey();
      } catch {
        return null;
      }
    });
    // The hub takes this only under the machine's key, so without one there is nothing to send.
    if (machineKey === null) return off;
    const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
    const environmentId = yield* identity.getEnvironmentId;
    const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk);
    const waiting = yield* Queue.sliding<{ readonly spoke: Spoke; readonly at: number }>(50);

    const send = Effect.fn("FleetHubSpoke.send")(function* (spoke: Spoke, at: number) {
      const now = yield* Clock.currentTimeMillis;
      yield* http.execute(
        HttpClientRequest.post(`${hub}/fleet/spoke`).pipe(
          HttpClientRequest.bodyText(
            encodeReport({
              ...spoke,
              environmentId,
              at: DateTime.formatIso(DateTime.makeUnsafe(at)),
              ageMs: Math.max(0, now - at),
            }),
            "application/json",
          ),
          HttpClientRequest.bearerToken(machineKey),
        ),
      );
    });
    yield* forkParked(
      Effect.forever(
        Queue.take(waiting).pipe(
          Effect.flatMap(({ spoke, at }) =>
            send(spoke, at).pipe(
              Effect.timeout(Duration.seconds(10)),
              Effect.retry({ times: 4, schedule: Schedule.exponential("1 second") }),
              // An older hub, or one that is down: the entry stays on the list, as before.
              Effect.catchCause((cause) =>
                Effect.logDebug("fleet hub didn't take what was said", { kind: spoke.kind, cause }),
              ),
            ),
          ),
        ),
      ),
    );
    const tell = Effect.fn("FleetHubSpoke.tell")(function* (spoke: Spoke) {
      const now = yield* Clock.currentTimeMillis;
      const at = spoke.kind === "message" ? Math.min(now, spoke.typedAt) : now;
      yield* Queue.offer(waiting, { spoke, at });
    });
    return { tell };
  }),
).pipe(Layer.provide(FetchHttpClient.layer));
