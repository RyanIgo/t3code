import type { UrgentRow } from "../phoneNow/phoneNowData";
import type { FleetGroup } from "./fleetSidebarData";

/** What a Needs you row's icon says: a question, an approval, a problem or a ticket. */
export type NeedIcon = "question" | "approval" | "problem" | "ticket";

export interface CompactNeed {
  readonly icon: NeedIcon;
  /** The short words on the row. */
  readonly title: string;
  /** Everything else, for the hover text. */
  readonly hover: string;
  readonly red: boolean;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A Needs you row as one line: an icon, a short title, the rest on hover. */
export function compactNeed(row: UrgentRow): CompactNeed {
  switch (row.kind) {
    case "need": {
      const { need } = row;
      const icon: NeedIcon =
        need.kind === "approval" ? "approval" : need.kind === "question" ? "question" : "problem";
      const title = need.item ? `#${need.item.number} ${need.item.title}` : need.text;
      const where = [need.app, need.chat].filter(Boolean).join(" · ");
      return {
        icon,
        title,
        hover: [where, need.item ? need.text : null].filter(Boolean).join("\n"),
        red: row.red,
      };
    }
    case "chat":
      return {
        icon: row.reason === "approval" ? "approval" : "question",
        title: row.title,
        hover: [row.app, row.reason === "approval" ? "Needs your approval" : "Asks you"]
          .filter(Boolean)
          .join(" · "),
        red: false,
      };
    case "asks":
      return {
        icon: "question",
        title: row.chat.chat ?? row.chat.app ?? "A chat",
        hover: [row.chat.app, plural(row.chat.asks.length, "question")].filter(Boolean).join(" · "),
        red: false,
      };
    case "hotfix":
      return {
        icon: "ticket",
        title: row.ticket.title,
        hover: [row.ticket.app, row.ticket.who, row.ticket.waitingFor].filter(Boolean).join(" · "),
        red: true,
      };
  }
}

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
