import type {
  FleetGroup,
  HubSidebar,
  HubSidebarThread,
  HubSidebarTicket,
} from "./fleetSidebarData";

/** One chat as the fleet sidebar sorts it; T3's own rules give its status and unread. */
export interface FleetChat {
  readonly key: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly status: string;
  readonly unread: boolean;
  /** Settled or snoozed in T3: only a question, an approval or the hub's waiting brings it up. */
  readonly quiet: boolean;
  readonly at: string;
}

export type NowReason = "approval" | "question" | "ticket" | "waiting" | "failed" | "finished";

export type NowEntry =
  | {
      readonly kind: "chat";
      readonly chat: FleetChat;
      readonly reason: NowReason;
      readonly detail: string | null;
      readonly app: string | null;
      readonly label: string | null;
    }
  | { readonly kind: "ticket"; readonly ticket: HubSidebarTicket };

const URGENCY: Record<NowReason, number> = {
  approval: 0,
  question: 1,
  ticket: 2,
  waiting: 3,
  failed: 4,
  finished: 5,
};

export const hubKey = (environmentId: string, threadId: string) => `${environmentId}:${threadId}`;

export function hubThreads(hub: HubSidebar | null): Map<string, HubSidebarThread> {
  return new Map((hub?.threads ?? []).map((t) => [hubKey(t.environmentId, t.threadId), t]));
}

/** Why a chat needs Rigo now, or null. A chat that's still working never does. */
export function nowReason(chat: FleetChat, hub: HubSidebarThread | undefined): NowReason | null {
  if (chat.status === "approval") return "approval";
  if (chat.status === "input" || chat.status === "request") return "question";
  if (chat.status === "preparing" || chat.status === "working") return null;
  if (hub?.waitingFor) return hub.group === "tickets" ? "ticket" : "waiting";
  if (chat.quiet) return null;
  if (chat.status === "failed" || chat.status === "limited") return "failed";
  if (chat.unread) return "finished";
  return null;
}

/** Everything waiting on Rigo: most urgent first, then oldest first within each kind. */
export function buildNow(chats: readonly FleetChat[], hub: HubSidebar | null): NowEntry[] {
  const byKey = hubThreads(hub);
  const entries: { entry: NowEntry; rank: number; at: string }[] = [];
  for (const chat of chats) {
    const mapped = byKey.get(hubKey(chat.environmentId, chat.threadId));
    const reason = nowReason(chat, mapped);
    if (!reason) continue;
    entries.push({
      entry: {
        kind: "chat",
        chat,
        reason,
        detail: mapped?.waitingFor ?? null,
        app: mapped?.app ?? null,
        label: mapped?.label ?? null,
      },
      rank: URGENCY[reason],
      at: chat.at,
    });
  }
  for (const ticket of hub?.waiting ?? []) {
    entries.push({ entry: { kind: "ticket", ticket }, rank: URGENCY.ticket, at: ticket.at ?? "" });
  }
  return entries
    .toSorted((a, b) => a.rank - b.rank || a.at.localeCompare(b.at))
    .map(({ entry }) => entry);
}

export interface RepoGroup {
  readonly group: FleetGroup;
  readonly chats: readonly { chat: FleetChat; label: string | null; needsYou: boolean }[];
}

export interface RepoSection {
  readonly app: string;
  readonly needsYou: number;
  readonly groups: readonly RepoGroup[];
  /** Other chats that are finished and seen, folded away. */
  readonly done: readonly FleetChat[];
}

const GROUP_ORDER: readonly FleetGroup[] = [
  "tickets",
  "frontend",
  "developer",
  "maintenance",
  "other",
];

/**
 * Each repo with its chats in Tickets, the three agents and Other. Repos the hub knows come
 * first in its order; a chat the hub hasn't placed yet (new, or off the hub) isn't listed.
 * `ordered`: the order is one Rigo saved, so it stands as it is.
 */
export function buildByRepo(
  chats: readonly FleetChat[],
  hub: HubSidebar | null,
  repoApps: readonly string[],
  ordered = false,
): RepoSection[] {
  if (!hub) return [];
  const byKey = hubThreads(hub);
  const apps = [...repoApps];
  const sections = new Map<
    string,
    { groups: Map<FleetGroup, RepoGroup["chats"][number][]>; done: FleetChat[] }
  >();
  const section = (app: string) => {
    if (!sections.has(app)) {
      sections.set(app, { groups: new Map(), done: [] });
      if (!apps.includes(app)) apps.push(app);
    }
    return sections.get(app)!;
  };
  for (const app of apps) section(app);
  for (const chat of chats) {
    const mapped = byKey.get(hubKey(chat.environmentId, chat.threadId));
    if (!mapped?.app) continue;
    const target = section(mapped.app);
    const needsYou = nowReason(chat, mapped) !== null;
    const settled = !needsYou && (chat.quiet || chat.status === "ready");
    if (mapped.group === "other" && settled) {
      target.done.push(chat);
      continue;
    }
    const list = target.groups.get(mapped.group) ?? [];
    list.push({ chat, label: mapped.label, needsYou });
    target.groups.set(mapped.group, list);
  }
  const built = apps.map((app) => {
    const { groups, done } = sections.get(app)!;
    const ordered = GROUP_ORDER.filter((g) => groups.has(g)).map((group) => ({
      group,
      chats: groups.get(group)!.toSorted((a, b) => b.chat.at.localeCompare(a.chat.at)),
    }));
    return {
      app,
      needsYou: ordered.reduce((n, g) => n + g.chats.filter((c) => c.needsYou).length, 0),
      groups: ordered,
      done: done.toSorted((a, b) => b.at.localeCompare(a.at)),
    };
  });
  if (ordered) return built;
  // Repos with nothing open sink to the bottom, so the list leads with work.
  const isEmpty = (s: RepoSection) => s.groups.length === 0 && s.done.length === 0;
  return [...built.filter((s) => !isEmpty(s)), ...built.filter(isEmpty)];
}
