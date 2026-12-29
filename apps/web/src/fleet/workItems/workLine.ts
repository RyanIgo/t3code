import type { ChatRoleType } from "../phoneRepos/phoneReposData";
import type { WorkMode } from "./workItems";

/** The chat's type sets how its agent works; the mode switch becomes a line and Pause. */
export const WORK_LINE_FLAG = "e3c5fc2a027f-ok";

/** Maintenance runs on its own at 5:00 am and 5:00 pm, Rigo's local time. */
const MAINTENANCE_HOURS = [5, 17] as const;

export const isPaused = (mode: WorkMode) => mode === "later";

/**
 * The mode word the agent is told when the chat isn't paused: a typed chat works the list with
 * helpers (Realtime); a plain or ticket chat works as an ordinary chat (Hands-on).
 */
export const runningMode = (role: ChatRoleType | null): WorkMode =>
  role === null ? "handson" : "realtime";

/**
 * The mode the agent works in. A typed chat still stored as Hands-on works as Realtime;
 * paused (Later) and plain or ticket chats keep theirs. Read only, so the flag going off restores
 * the stored mode. The hub reads it the same way (fleet/hub/workItems.mjs chatMode).
 */
export const agentMode = (role: ChatRoleType | null | undefined, mode: WorkMode): WorkMode =>
  mode === "handson" && role ? "realtime" : mode;

/** After the chat's type changes, the mode word to store so the agent hears the new way; null keeps it. */
export function modeForRole(role: ChatRoleType | null, mode: WorkMode): WorkMode | null {
  if (isPaused(mode)) return null;
  const next = runningMode(role);
  return next === mode ? null : next;
}

const clockLabel = (at: Date) => at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The next 5:00 am or 5:00 pm after `now`. */
export function nextMaintenanceRun(now: Date): Date {
  for (const offset of [0, 1]) {
    for (const hour of MAINTENANCE_HOURS) {
      const at = new Date(now);
      at.setDate(at.getDate() + offset);
      at.setHours(hour, 0, 0, 0);
      if (at > now) return at;
    }
  }
  return now;
}

export interface WorkLine {
  readonly type: string;
  readonly how: string;
  readonly next: string | null;
}

/** How this chat's agent works, from its type; plain and ticket chats get none. */
export function workLine(
  role: ChatRoleType | null,
  context: { readonly checkIn: string | null; readonly now: Date },
): WorkLine | null {
  switch (role) {
    case "frontend":
      return {
        type: "Front-end",
        how: "works with you in the chat and hands bigger pieces to helpers",
        next: null,
      };
    case "developer":
      return {
        type: "Developer",
        how: "builds the charter milestone by milestone",
        next: context.checkIn ? `next check-in ${context.checkIn}` : null,
      };
    case "maintenance":
      return {
        type: "Maintenance",
        how: `runs on its own at ${MAINTENANCE_HOURS.map((hour) => clockLabel(new Date(2000, 0, 1, hour))).join(" and ")}`,
        next: `next run ${clockLabel(nextMaintenanceRun(context.now))}`,
      };
    case "support":
      return { type: "Support", how: "works with you in the chat on short-term work", next: null };
    case null:
      return null;
  }
}
