/**
 * Fleet fork (#67): who did what on a Work Item. The hub logs every op on a chat's items with its
 * actor (fleet/hub/activity.mjs); the card shows one item's lines under History.
 */

/** Rigo, the chat that owns the items, another chat (a helper), or an agent from before #67. */
export type ActorKind = "rigo" | "dev" | "helper" | "agent";
const KINDS: ReadonlyArray<ActorKind> = ["rigo", "dev", "helper", "agent"];

export interface ActivityEntry {
  readonly at: string;
  readonly item: number | null;
  /** The items a deploy line carries. */
  readonly items: ReadonlyArray<number>;
  readonly kind: ActorKind;
  readonly actor: string | null;
  readonly what: string;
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
}

function whoOf(entry: ActivityEntry, chats: ActivityLog["activityChats"]): string {
  if (entry.kind === "rigo") return "Rigo";
  if (entry.kind === "dev") return "this chat";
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
            },
          ]
        : [],
    )
    .reverse();
}
