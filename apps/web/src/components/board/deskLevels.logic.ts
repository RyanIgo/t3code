/** Fleet fork: a chat's or item's level (planner, story lead, helper, quick fix), without the look. */
import type { DeskItem } from "./desk.logic";
import type { ChatRole } from "./deskNotes.logic";

export type DeskLevel = "planner" | "lead" | "helper" | "fix";

const QUICK_FIX_TYPES = new Set(["Bug", "Maintenance"]);

/** A chat's level from its recorded role and the item it's on. Null for the day's chat or unknown. */
export function deskLevel(
  role: ChatRole | null | undefined,
  item: DeskItem | null,
): DeskLevel | null {
  if (role === "planner") return "planner";
  if (role === "helper") return "helper";
  if (role === "work" || (role == null && item)) return itemLevel(item);
  return null;
}

/** An item's level when a chat leads it: a quick fix for bugs and maintenance, else a story. */
export function itemLevel(item: DeskItem | null | undefined): DeskLevel {
  return item && QUICK_FIX_TYPES.has(item.workType ?? "") ? "fix" : "lead";
}
