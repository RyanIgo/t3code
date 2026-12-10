/**
 * Fleet fork (#67): who did what on a Work Item. The hub logs every op on a chat's items with its
 * actor (fleet/hub/activity.mjs); the card shows one item's lines under History.
 */

/**
 * Rigo (signed in, #70), the chat that owns the items, another chat (a helper), an agent from
 * before #67, the hub itself (#72: a wake it sent the dev thread), or a write with neither sign-in
 * nor chat (never counted as Rigo).
 */
export type ActorKind = "rigo" | "dev" | "helper" | "hub" | "agent" | "unattributed";
const KINDS: ReadonlyArray<ActorKind> = ["rigo", "dev", "helper", "hub", "agent", "unattributed"];

/** #70: where the hub that took the write runs, and the commit it runs. */
interface ActivityStamp {
  readonly environment: "preview" | "live";
  readonly build: string | null;
}

export type ActivityFilter = "agent-testing" | "rigo-preview" | "rigo-live";
export const ACTIVITY_FILTERS: ReadonlyArray<{
  readonly value: ActivityFilter;
  readonly label: string;
}> = [
  { value: "agent-testing", label: "Agent testing" },
  { value: "rigo-preview", label: "Rigo on preview" },
  { value: "rigo-live", label: "Rigo on live" },
];

export interface ActivityEntry {
  readonly at: string;
  readonly item: number | null;
  /** The items a deploy line carries. */
  readonly items: ReadonlyArray<number>;
  readonly kind: ActorKind;
  readonly actor: string | null;
  readonly what: string;
  readonly stamp: ActivityStamp | null;
  /** The hub files each stamped line under one filter, or none. */
  readonly filter: ActivityFilter | null;
}

export interface ActivityChat {
  readonly title: string | null;
  readonly environmentId: string | null;
}

export interface ActivityLog {
  readonly activity: ReadonlyArray<ActivityEntry>;
  readonly activityChats: Readonly<Record<string, ActivityChat>>;
}

const strOrNull = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;

function parseStamp(raw: unknown): ActivityStamp | null {
  const stamp = raw as Record<string, unknown> | null;
  if (!stamp || (stamp.environment !== "preview" && stamp.environment !== "live")) return null;
  return { environment: stamp.environment, build: strOrNull(stamp.build) };
}

function parseEntry(raw: unknown): ActivityEntry | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry.at !== "string" || typeof entry.what !== "string") return null;
  return {
    at: entry.at,
    item: typeof entry.item === "number" ? entry.item : null,
    items: Array.isArray(entry.items)
      ? entry.items.filter((n): n is number => typeof n === "number")
      : [],
    kind: KINDS.includes(entry.kind as ActorKind) ? (entry.kind as ActorKind) : "agent",
    actor: strOrNull(entry.actor),
    what: entry.what,
    stamp: parseStamp(entry.stamp),
    filter: ACTIVITY_FILTERS.find((option) => option.value === entry.filter)?.value ?? null,
  };
}

export function parseActivity(body: unknown): ActivityLog {
  const entry = (body ?? {}) as Record<string, unknown>;
  const chats: Record<string, ActivityChat> = {};
  const rawChats = entry.activityChats;
  if (rawChats && typeof rawChats === "object")
    for (const [threadId, raw] of Object.entries(rawChats as Record<string, unknown>)) {
      const chat = raw as Record<string, unknown> | null;
      chats[threadId] = {
        title: strOrNull(chat?.title),
        environmentId: strOrNull(chat?.environmentId),
      };
    }
  return {
    activity: Array.isArray(entry.activity)
      ? entry.activity.flatMap((raw: unknown) => parseEntry(raw) ?? [])
      : [],
    activityChats: chats,
  };
}

export interface ActivityRow {
  readonly key: string;
  readonly at: string;
  readonly kind: ActorKind;
  /** "Rigo", "this chat", `helper "<title>"` or "agent". */
  readonly who: string;
  /** The helper's chat, to link to. */
  readonly chat: { readonly threadId: string; readonly environmentId: string | null } | null;
  readonly what: string;
  readonly filter: ActivityFilter | null;
  /** "live · abc1234": where the write landed and the build that took it. */
  readonly where: string | null;
}

function whoOf(entry: ActivityEntry, chats: ActivityLog["activityChats"]): string {
  if (entry.kind === "rigo") return "Rigo";
  if (entry.kind === "unattributed") return "not signed in";
  if (entry.kind === "dev") return "this chat";
  if (entry.kind === "hub") return "hub";
  if (entry.kind === "agent" || !entry.actor) return "agent";
  const title = chats[entry.actor]?.title;
  return title ? `helper "${title}"` : `helper ${entry.actor.slice(-8)}`;
}

/** One item's activity, newest first. */
export function itemActivityRows(log: ActivityLog, number: number): ReadonlyArray<ActivityRow> {
  return log.activity
    .flatMap((entry, index) =>
      entry.item === number || entry.items.includes(number)
        ? [
            {
              key: `${index}:${entry.at}`,
              at: entry.at,
              kind: entry.kind,
              who: whoOf(entry, log.activityChats),
              chat:
                entry.kind === "helper" && entry.actor
                  ? {
                      threadId: entry.actor,
                      environmentId: log.activityChats[entry.actor]?.environmentId ?? null,
                    }
                  : null,
              what: entry.what,
              filter: entry.filter,
              where: entry.stamp
                ? [entry.stamp.environment, entry.stamp.build?.slice(0, 7)]
                    .filter(Boolean)
                    .join(" · ")
                : null,
            },
          ]
        : [],
    )
    .reverse();
}
