import { Option, Schema } from "effect";

import { createHubResource } from "../hubResource";

/** Fleet fork: the hub's GET /fleet/sidebar (fleet/hub/sidebarView.mjs). */
const FLEET_GROUPS = ["tickets", "frontend", "developer", "maintenance", "other"] as const;
export type FleetGroup = (typeof FLEET_GROUPS)[number];

const HubSidebar = Schema.Struct({
  repos: Schema.Array(Schema.Struct({ app: Schema.String, repo: Schema.NullOr(Schema.String) })),
  threads: Schema.Array(
    Schema.Struct({
      environmentId: Schema.String,
      threadId: Schema.String,
      app: Schema.NullOr(Schema.String),
      group: Schema.Literals(FLEET_GROUPS),
      label: Schema.NullOr(Schema.String),
      waitingFor: Schema.NullOr(Schema.String),
    }),
  ),
  waiting: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      app: Schema.String,
      title: Schema.String,
      waitingFor: Schema.String,
      at: Schema.NullOr(Schema.String),
    }),
  ),
  /** #62: every open ticket's chat, listed or not; older hubs leave it out. */
  ticketChats: Schema.optional(
    Schema.Array(
      Schema.Struct({ threadId: Schema.String, app: Schema.String, label: Schema.String }),
    ),
  ),
});
export type HubSidebar = typeof HubSidebar.Type;
export type HubSidebarThread = HubSidebar["threads"][number];
export type HubSidebarTicket = HubSidebar["waiting"][number];

const decode = Schema.decodeUnknownOption(HubSidebar);

function parseHubSidebar(body: unknown): HubSidebar | null {
  return Option.getOrNull(decode(body));
}

const sidebar = createHubResource("/fleet/sidebar", parseHubSidebar, null, 30_000, {
  live: true,
  // #94: an answer that doesn't decode is the hub failing, not "not on a hub".
  invalid: (value) => value === null,
});

/** The hub's sidebar data, or null when T3 isn't open from the hub. Refreshes every 30s. */
export const useHubSidebar = sidebar.useValue;
/** #94: whether the last sidebar read failed (status, "bad answer", "unreachable"), and Retry. */
export const useHubSidebarStatus = sidebar.useStatus;
export const retryHubSidebar = sidebar.refresh;

export const FLEET_GROUP_NAMES: Record<FleetGroup, string> = {
  tickets: "Tickets",
  frontend: "Front-end developer",
  developer: "Developer",
  maintenance: "Maintenance",
  other: "Other chats",
};

/**
 * What the hub knows about one chat: its repo and which agent it is. A ticket's chat the hub
 * doesn't list (settled, snoozed, or its machine not heard from lately) still counts as the
 * ticket's (#62). Null off the hub.
 */
export function fleetChatOf(
  hub: HubSidebar | null,
  environmentId: string,
  threadId: string,
): HubSidebarThread | null {
  if (!hub) return null;
  const listed =
    hub.threads.find((t) => t.environmentId === environmentId && t.threadId === threadId) ??
    hub.threads.find((t) => t.threadId === threadId);
  if (listed) return listed;
  const ticket = hub.ticketChats?.find((t) => t.threadId === threadId);
  return ticket
    ? {
        environmentId,
        threadId,
        app: ticket.app,
        group: "tickets",
        label: ticket.label,
        waitingFor: null,
      }
    : null;
}

/** #62: whether the hub files this chat under Tickets; re-renders only when that changes. */
export const useIsTicketChat = (environmentId: string, threadId: string): boolean =>
  sidebar.useSelect((hub) => fleetChatOf(hub, environmentId, threadId)?.group === "tickets");

/** What the hub knows about one chat (fleetChatOf). Null off the hub. */
export function useFleetChat(environmentId: string, threadId: string): HubSidebarThread | null {
  return fleetChatOf(useHubSidebar(), environmentId, threadId);
}
