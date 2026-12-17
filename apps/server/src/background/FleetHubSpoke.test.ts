import { describe, expect, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  OrchestrationV2Command,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import * as Sqlite from "../persistence/Sqlite.ts";
import { deletedThreadsSince } from "./FleetHubReporter.ts";
import { spokeFrom } from "./FleetHubSpoke.ts";

const browser = { subject: "one-time-token" };
type Message = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;
const typed = (extra: Partial<Message> = {}): Message => ({
  type: "message.dispatch",
  commandId: CommandId.make("c1"),
  threadId: ThreadId.make("t1"),
  messageId: MessageId.make("m1"),
  text: "approved",
  attachments: [],
  createdBy: "user",
  creationSource: "web",
  dispatchMode: { type: "queue_after_active" },
  typedAt: "2026-12-17T10:00:00.000Z",
  ...extra,
});

describe("what a client's message says its owner typed", () => {
  it("is the message with its id, from the web, desktop or mobile app", () => {
    const typedAt = Date.parse("2026-12-17T10:00:00.000Z");
    const spoke = { kind: "message", threadId: "t1", id: "m1", text: "approved", typedAt };
    expect(spokeFrom(typed(), [], browser)).toEqual(spoke);
    expect(spokeFrom(typed({ creationSource: "mobile" }), [], browser)).toEqual(spoke);
  });

  it.each<[string, Partial<Message>]>([
    ["an agent's", { senderThreadId: ThreadId.make("t2") }],
    ["a scheduled task's", { scheduledTaskId: "s1" as Message["scheduledTaskId"] & string }],
    ["a guest's", { guestMessageId: "g1" as Message["guestMessageId"] & string }],
    ["one through MCP", { creationSource: "mcp" }],
    ["a hub wake", { creationSource: "server" }],
    ["one with a field this doesn't know", { sourcePlanRef: {} as never }],
    ["a long one", { text: `approved ${"x".repeat(40)}` }],
    ["an empty one", { text: " " }],
    ["an app's or a page's, which no composer sent", { typedAt: undefined }],
  ])("is nothing for %s", (_, extra) => {
    expect(spokeFrom(typed(extra), [], browser)).toBeNull();
  });

  it("is nothing from the dev credential agents test with", () => {
    expect(spokeFrom(typed(), [], { subject: "reusable-dev-token-child" })).toBeNull();
  });
});

describe("a pop-up answered in a client", () => {
  const requestId = RuntimeRequestId.make("r1");
  const respond = {
    type: "runtime-request.respond",
    commandId: CommandId.make("c2"),
    threadId: ThreadId.make("t1"),
    requestId,
  } as const;
  const answered = (answers: Record<string, unknown>, id = requestId) =>
    [
      {
        event: {
          type: "turn-item.updated",
          payload: {
            type: "user_input_request",
            requestId: id,
            questions: [
              { id: "q1", question: "Which color?" },
              { id: "q2", question: "Which sides?" },
            ],
            questionAnswer: { requestId: id, answers, attachmentsByQuestionId: {} },
          },
        },
      },
    ] as unknown as Parameters<typeof spokeFrom>[1];

  it("carries each answered question's own words", () => {
    expect(spokeFrom(respond, answered({ q1: "Blue", q2: ["Left", "Top"] }), browser)).toEqual({
      kind: "popup",
      threadId: "t1",
      id: "r1",
      questions: [
        { question: "Which color?", answer: "Blue" },
        { question: "Which sides?", answer: "Left, Top" },
      ],
    });
  });

  it("is nothing for another request, no answer, or a tool approval", () => {
    const other = RuntimeRequestId.make("r2");
    expect(spokeFrom(respond, answered({ q1: "Blue" }, other), browser)).toBeNull();
    expect(spokeFrom(respond, answered({ q1: "" }), browser)).toBeNull();
    expect(spokeFrom({ ...respond, decision: "accept" }, [], browser)).toBeNull();
  });
});

it.effect("lists the chats deleted lately, not live, archived or long-gone ones", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const add = (id: string, deletedAt: string | null) =>
      sql`INSERT INTO orchestration_v2_projection_threads ${sql.insert({
        thread_id: id,
        project_id: "p1",
        title: id,
        default_provider: "codex",
        runtime_mode: "full-access",
        interaction_mode: "default",
        created_at: "2026-12-01T00:00:00.000Z",
        updated_at: "2026-12-01T00:00:00.000Z",
        archived_at: "2026-12-01T00:00:00.000Z",
        deleted_at: deletedAt,
        payload_json: "{}",
      })}`;
    yield* add("live", null);
    yield* add("old", "2026-11-01T00:00:00.000Z");
    yield* add("gone", "2026-12-16T00:00:00.000Z");
    const since = DateTime.makeUnsafe("2026-12-03T00:00:00.000Z").epochMilliseconds;
    expect(yield* deletedThreadsSince(since)).toEqual(["gone"]);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
