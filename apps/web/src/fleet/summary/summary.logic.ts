import { Option, Schema } from "effect";

import { dayOf, presetRange } from "../progress/progress.logic";

/** Fleet fork: the Friday summary's release flag and what GET /fleet/summary answers. */
export const FRIDAY_SUMMARY_FLAG = "9068b91c4acc";

const Status = Schema.Literals(["green", "amber", "red"]);
export type GoalStatus = typeof Status.Type;
const NullableString = Schema.NullOr(Schema.String);

const Summary = Schema.Struct({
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
