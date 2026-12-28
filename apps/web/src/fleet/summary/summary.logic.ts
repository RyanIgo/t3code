import { Option, Schema } from "effect";

import { dayOf, presetRange } from "../progress/progress.logic";

const Status = Schema.Literals(["green", "amber", "red"]);
export type GoalStatus = typeof Status.Type;
const NullableString = Schema.NullOr(Schema.String);

const Case = Schema.Struct({
  item: Schema.String,
  number: Schema.Number,
  text: Schema.String,
  at: Schema.String,
});

const AgentLogEntry = Schema.Struct({
  title: Schema.String,
  app: NullableString,
  threadId: Schema.String,
  environmentId: NullableString,
  number: Schema.Number,
  milestones: Schema.Struct({ done: Schema.Number, total: Schema.Number }),
  windows: Schema.Array(Schema.Struct({ key: Schema.String, label: Schema.String })),
  agentMs: Schema.Number,
  costUsd: Schema.NullOr(Schema.Number),
  byWindow: Schema.Record(Schema.String, Schema.Number),
  week: Schema.String,
  rows: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      name: Schema.String,
      number: Schema.Number,
      status: Schema.String,
      outcome: Schema.String,
      landed: Schema.Boolean,
      agentMs: Schema.Number,
      costUsd: Schema.NullOr(Schema.Number),
      byWindow: Schema.Record(Schema.String, Schema.Number),
    }),
  ),
  review: Schema.NullOr(Schema.Struct({ averageMs: Schema.Number, cards: Schema.Number })),
  context: Schema.Struct({
    answered: Schema.Number,
    fromHub: Schema.Number,
    inChat: Schema.Array(Schema.Struct({ ...Case.fields, where: Schema.optional(Schema.String) })),
    corrections: Schema.Array(Schema.Struct({ ...Case.fields, fixed: Schema.Boolean })),
    reAsks: Schema.Array(Case),
    held: Schema.NullOr(Schema.Boolean),
  }),
});
export type AgentLogEntry = typeof AgentLogEntry.Type;
export type AgentLogContext = AgentLogEntry["context"];

const Summary = Schema.Struct({
  /** Only from a hub with the agent log's flag on. */
  agentLog: Schema.optional(Schema.Array(AgentLogEntry)),
  goals: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(["charter", "objective"]),
      app: NullableString,
      title: Schema.String,
      more: Schema.optional(Schema.Array(Schema.String)),
      status: Status,
      why: Schema.String,
      milestones: Schema.NullOr(Schema.Struct({ done: Schema.Number, total: Schema.Number })),
      threadId: NullableString,
      environmentId: NullableString,
      number: Schema.NullOr(Schema.Number),
    }),
  ),
  shipped: Schema.Array(
    Schema.Struct({
      app: Schema.String,
      releases: Schema.Number,
      lines: Schema.Array(Schema.String),
      more: Schema.Number,
    }),
  ),
  spend: Schema.NullOr(
    Schema.Struct({
      costUsd: Schema.NullOr(Schema.Number),
      agentMs: Schema.Number,
      runs: Schema.Number,
      pricesKnown: Schema.Boolean,
    }),
  ),
  decisions: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      app: NullableString,
      text: Schema.String,
      type: Schema.String,
      threadId: Schema.String,
      environmentId: NullableString,
      number: Schema.Number,
      item: NullableString,
    }),
  ),
});
export type Summary = typeof Summary.Type;
export type Goal = Summary["goals"][number];

const decodeSummary = Schema.decodeUnknownOption(Summary);
export const parseSummary = (body: unknown): Summary | null =>
  Option.getOrNull(decodeSummary(body));

export const STATUS_TEXT: Record<GoalStatus, string> = {
  green: "On track",
  amber: "Watch",
  red: "Off track",
};

export type WeekId = "this" | "last";

/** Monday to today for this week; Monday to Sunday for last week (New York days). */
export function weekRange(week: WeekId, now: Date = new Date()): { from: string; to: string } {
  const today = dayOf(now);
  const thisWeek = presetRange("week", today);
  if (week === "this") return thisWeek;
  const monday = Date.parse(`${thisWeek.from}T12:00:00Z`);
  const day = (offset: number) => new Date(monday + offset * 86_400_000).toISOString().slice(0, 10);
  return { from: day(-7), to: day(-1) };
}

/** "3 of 5 milestones done" */
export const milestonesText = (milestones: { done: number; total: number }): string =>
  `${milestones.done} of ${milestones.total} milestone${milestones.total === 1 ? "" : "s"} done`;

/** Agent time as a reader says it: "41m", "2.6h", "–" for none. */
export function agentTimeText(ms: number): string {
  if (ms <= 0) return "–";
  const minutes = ms / 60_000;
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))}m`;
  return `${(minutes / 60).toFixed(1)}h`;
}

/** The context tile: its headline and the line under it. */
export function contextText(context: AgentLogContext): {
  headline: string;
  tone: "good" | "warn" | "none";
  line: string;
} {
  if (context.held === null)
    return { headline: "No asks", tone: "none", line: "nothing asked or checked this week" };
  if (context.held)
    return {
      headline: "Held",
      tone: "good",
      line:
        context.answered > 0
          ? `${context.fromHub} of ${context.answered} answered without opening the chat`
          : "no corrections or re-asks",
    };
  const parts = [
    context.inChat.length
      ? `${context.inChat.length} of ${context.answered} answered outside the hub`
      : null,
    context.corrections.length
      ? `${context.corrections.length} correction${context.corrections.length === 1 ? "" : "s"}`
      : null,
    context.reAsks.length
      ? `${context.reAsks.length} re-ask${context.reAsks.length === 1 ? "" : "s"}`
      : null,
  ].filter(Boolean);
  return { headline: "Slipped", tone: "warn", line: parts.join(", ") };
}
