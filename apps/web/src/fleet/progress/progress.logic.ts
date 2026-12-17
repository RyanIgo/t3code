import { Option, Schema } from "effect";

/**
 * Fleet fork: the Progress page's rules, kept pure: the range and its address, what the hub's
 * history says (GET /fleet/history), and how a gap in it is shown. A number that isn't there is
 * never a 0.
 */

const TIME_ZONE = "America/New_York";
const DAY_MS = 24 * 60 * 60_000;
const MAX_DAYS = 400;

const NullableString = Schema.NullOr(Schema.String);
const SUMS = {
  agentRunTimeSumMs: Schema.Number,
  runs: Schema.Number,
  costUsd: Schema.NullOr(Schema.Number),
};
const Sums = Schema.Struct({
  ...SUMS,
  runsStillOpen: Schema.Number,
  releases: Schema.Struct({ done: Schema.Number, failed: Schema.Number }),
  delivered: Schema.Number,
  tests: Schema.Struct({ passed: Schema.Number, failed: Schema.Number }),
  ownTimeEstimateMs: Schema.Number,
  endedRunsWithoutTokens: Schema.Number,
  runsWithoutPrice: Schema.Number,
  runsWithUnpricedSubagents: Schema.Number,
});
export type Sums = typeof Sums.Type;

const History = Schema.Struct({
  since: Schema.Struct({
    delivered: NullableString,
    releases: NullableString,
    tests: NullableString,
    runs: NullableString,
    ownTime: NullableString,
  }),
  pricesKnown: Schema.Boolean,
  unpricedModels: Schema.Array(Schema.String),
  totals: Sums,
  before: Schema.NullOr(Schema.Struct({ from: Schema.String, totals: Sums })),
  days: Schema.Array(Schema.Struct({ day: Schema.String, delivered: Schema.Number })),
  repos: Schema.Array(Schema.Struct({ app: Schema.String, ...Sums.fields })),
  machines: Schema.Array(
    Schema.Struct({
      environmentId: Schema.String,
      machine: Schema.String,
      firstRunAt: NullableString,
      lastRunAt: NullableString,
      ...SUMS,
    }),
  ),
  delivered: Schema.optional(
    Schema.Array(
      Schema.Struct({
        at: Schema.String,
        day: Schema.String,
        threadId: NullableString,
        number: Schema.NullOr(Schema.Number),
        title: NullableString,
        type: NullableString,
      }),
    ),
  ),
});
export type History = typeof History.Type;
export type Source = keyof History["since"];

const decodeHistory = Schema.decodeUnknownOption(History);
export const parseHistory = (body: unknown): History | null =>
  Option.getOrNull(decodeHistory(body));

const zoneDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
/** The New York day of an instant, as 2026-12-17. */
export const dayOf = (at: Date | string): string => zoneDay.format(new Date(at));

const noon = (day: string) => Date.parse(`${day}T12:00:00Z`);
const addDays = (day: string, n: number): string =>
  new Date(noon(day) + n * DAY_MS).toISOString().slice(0, 10);
const isDay = (value: string | undefined): value is string =>
  value !== undefined &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(noon(value)) &&
  addDays(value, 0) === value;
const daysFrom = (from: string, to: string) => Math.round((noon(to) - noon(from)) / DAY_MS) + 1;
/** The Monday of a day's week. */
const mondayOf = (day: string) => addDays(day, -((new Date(noon(day)).getUTCDay() + 6) % 7));

export const PRESETS = [
  { id: "week", label: "This week" },
  { id: "7d", label: "Last 7 days" },
  { id: "month", label: "This month" },
] as const;
export type PresetId = (typeof PRESETS)[number]["id"];
export type RangeId = PresetId | "dates";

export interface ProgressSearch {
  readonly range?: RangeId;
  readonly from?: string;
  readonly to?: string;
  readonly repo?: string;
}
export interface ProgressRange {
  readonly id: RangeId;
  readonly from: string;
  readonly to: string;
  readonly days: number;
}

export function presetRange(id: PresetId, today: string): { from: string; to: string } {
  if (id === "week") return { from: mondayOf(today), to: today };
  if (id === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  return { from: addDays(today, -6), to: today };
}

/** The page's part of the address; a range that isn't one is dropped. */
export function parseProgressSearch(search: Record<string, unknown>): ProgressSearch {
  const text = (value: unknown) =>
    typeof value === "string" && value.length > 0 && value.length < 200 ? value : undefined;
  const from = text(search.from);
  const to = text(search.to);
  const repo = text(search.repo);
  const range = [...PRESETS.map(({ id }) => id), "dates" as const].find(
    (id) => id === search.range,
  );
  return {
    ...(range ? { range } : {}),
    ...(isDay(from) && isDay(to) && from <= to && daysFrom(from, to) <= MAX_DAYS
      ? { from, to }
      : {}),
    ...(repo ? { repo } : {}),
  };
}

/**
 * The range an address names. The dates decide, so an old link shows the days it was sent for;
 * the name only tells two presets with the same dates apart.
 */
export function rangeOf(search: ProgressSearch, today: string): ProgressRange {
  const { from, to } =
    search.from && search.to
      ? { from: search.from, to: search.to }
      : presetRange(search.range && search.range !== "dates" ? search.range : "7d", today);
  const fits = (id: PresetId) => {
    const preset = presetRange(id, today);
    return preset.from === from && preset.to === to;
  };
  const id =
    search.range === "dates"
      ? "dates"
      : search.range && fits(search.range)
        ? search.range
        : ((["7d", "week", "month"] as const).find(fits) ?? "dates");
  return { id, from, to, days: daysFrom(from, to) };
}

/** Both dates picked, put in order and cut to what the hub answers; null while one is missing. */
export function pickedRange(
  from: string,
  to: string,
  today: string,
): { from: string; to: string } | null {
  if (!isDay(from) || !isDay(to)) return null;
  const [first, last] = from <= to ? [from, to] : [to, from];
  const end = last > today ? today : last;
  const start = first > end ? end : first;
  const earliest = addDays(end, 1 - MAX_DAYS);
  return { from: start < earliest ? earliest : start, to: end };
}

const dayFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  weekday: "short",
  day: "numeric",
  month: "short",
});
/** "Fri 11 Dec" */
export const dayText = (day: string): string => dayFormat.format(noon(day)).replace(",", "");
/** "11 Dec" */
const shortDay = (day: string) => dayText(day).split(" ").slice(1).join(" ");
const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});
export const momentText = (at: string): string =>
  `${dayText(dayOf(at))}, ${timeFormat.format(new Date(at))}`;

export function rangeText({ from, to }: Pick<ProgressRange, "from" | "to">): string {
  if (from === to) return `${dayText(from)} ${from.slice(0, 4)}`;
  const year = from.slice(0, 4) === to.slice(0, 4) ? "" : ` ${from.slice(0, 4)}`;
  return `${dayText(from)}${year} to ${dayText(to)} ${to.slice(0, 4)}`;
}
export const beforeText = (days: number): string =>
  days === 1 ? "the day before" : days === 7 ? "the week before" : `the ${days} days before`;

export const hoursText = (ms: number): string =>
  `${(ms / 3_600_000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} h`;
export const costText = (usd: number): string =>
  usd.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Whether a source has anything for a range: none of it, only its later days, or all of it. */
export function coverage(
  since: string | null,
  range: Pick<ProgressRange, "from" | "to">,
): "none" | "part" | "all" {
  if (since === null || dayOf(since) > range.to) return "none";
  return dayOf(since) > range.from ? "part" : "all";
}

/** The same figure for the time before, only where that whole time has records. */
export function earlier<T>(
  history: History,
  source: Source,
  value: (totals: Sums) => T | null,
): T | null {
  const { before, since } = history;
  const start = since[source];
  if (!before || start === null || dayOf(start) > dayOf(before.from)) return null;
  return value(before.totals);
}

export interface Bar {
  readonly key: string;
  readonly label: string;
  /** Null: from before there are records. */
  readonly value: number | null;
}
const MOST_DAY_BARS = 21;

/** Delivered per day, or per week (Monday on) when the days would be too many to read. */
export function bars(history: Pick<History, "days" | "since">): {
  readonly by: "day" | "week";
  readonly bars: ReadonlyArray<Bar>;
} {
  const start = history.since.delivered === null ? null : dayOf(history.since.delivered);
  const known = (day: string) => start !== null && day >= start;
  const byDay = history.days.length <= MOST_DAY_BARS;
  const groups = new Map<string, { first: string; value: number | null }>();
  for (const { day, delivered } of history.days) {
    const key = byDay ? day : mondayOf(day);
    const group = groups.get(key) ?? { first: day, value: null };
    if (known(day)) group.value = (group.value ?? 0) + delivered;
    groups.set(key, group);
  }
  const named = history.days.length <= 7;
  return {
    by: byDay ? "day" : "week",
    bars: [...groups].map(([key, { first, value }]) => ({
      key,
      value,
      label: !byDay
        ? shortDay(first)
        : named
          ? dayText(first).split(" ").slice(0, 2).join(" ")
          : String(Number(first.slice(8))),
    })),
  };
}

const runsText = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;

const SOURCE_NAMES: Record<Source, string> = {
  delivered: "delivered",
  releases: "releases",
  tests: "tests",
  runs: "agent time and cost",
  ownTime: "your time",
};

/** What this range's numbers leave out, one short line each. */
export function gapLines(
  history: History,
  range: Pick<ProgressRange, "from" | "to">,
  /** What is on screen: the totals, or one repo's row. */
  sums: Sums = history.totals,
): ReadonlyArray<string> {
  const { since, machines } = history;
  const lines: string[] = [];
  const late = (Object.keys(SOURCE_NAMES) as Source[]).filter(
    (source) => coverage(since[source], range) !== "all",
  );
  if (late.length > 0)
    lines.push(
      `Records start later than this range: ${late
        .map((source) => {
          const start = since[source];
          return `${SOURCE_NAMES[source]} ${start === null ? "nothing yet" : `from ${shortDay(dayOf(start))}`}`;
        })
        .join(", ")}.`,
    );
  const silent = machines.filter((machine) => machine.lastRunAt === null).length;
  if (silent > 0)
    lines.push(
      `${silent} of ${machines.length} machines ${silent === 1 ? "hasn't" : "haven't"} sent anything yet, so agent time, AI cost and your time read low. A dash means no runs were received.`,
    );
  const left = [
    ...(sums.endedRunsWithoutTokens > 0
      ? [`${runsText(sums.endedRunsWithoutTokens)} without token counts`]
      : []),
    ...(history.pricesKnown && sums.runsWithoutPrice > 0
      ? [
          `${runsText(sums.runsWithoutPrice)} on a model without a known price${sums === history.totals ? ` (${history.unpricedModels.join(", ")})` : ""}`,
        ]
      : []),
    ...(sums.runsWithUnpricedSubagents > 0
      ? [`subagents inside ${runsText(sums.runsWithUnpricedSubagents)}, which can't be priced`]
      : []),
  ];
  if (!history.pricesKnown) lines.push("The list prices couldn't be fetched, so there is no cost.");
  else if (left.length > 0) lines.push(`Left out of the cost: ${left.join("; ")}.`);
  if (sums.runsStillOpen > 0)
    lines.push(
      `${runsText(sums.runsStillOpen)} still going ${sums.runsStillOpen === 1 ? "counts" : "count"} once ended.`,
    );
  return lines;
}

/** What the numbers mean. */
export const MEANINGS = [
  [
    "Delivered",
    "each Work Item once, on the day it first went live, or the day it was finished if it never ships in a release. Reopened and won't-do items don't count.",
  ],
  [
    "Agent time",
    "every run's time added up, so runs side by side each count in full. It includes waiting on an answer.",
  ],
  [
    "Your time",
    "an estimate from when you wrote, answered, tested and pressed Deploy. Gaps over 15 minutes are left out.",
  ],
  ["AI cost", "an estimate at list prices, not what the plans bill."],
] as const;

const TYPES: Record<string, string> = { bug: "Bug", fix: "Fix", feature: "Feature" };
export const typeText = (type: string | null): string => (type && TYPES[type]) ?? "–";
