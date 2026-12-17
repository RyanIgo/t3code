import type { FleetGroup } from "./fleetSidebarData";

const GROUP_WORD: Record<FleetGroup, string | null> = {
  tickets: "Ticket",
  frontend: "Front-end",
  developer: "Developer",
  maintenance: "Maintenance",
  other: null,
};

/** A pinned chat's second line: its repo and what kind of chat it is ("Precon · Ticket"). */
export function pinContext(
  chat: { readonly app: string | null; readonly group: FleetGroup } | null,
): string | null {
  if (!chat) return null;
  const parts = [chat.app, GROUP_WORD[chat.group]].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(" · ") : null;
}
