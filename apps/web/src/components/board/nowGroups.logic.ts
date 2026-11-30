/** Where the agents' side of Now stands: what's moving, what waits, what's left to tidy. */
export type BehindGroup = "working" | "deploy" | "waiting" | "wrapup" | "finished";

export const BEHIND_GROUPS: ReadonlyArray<{
  readonly group: BehindGroup;
  readonly label: string;
  readonly hint: string;
}> = [
  { group: "working", label: "Working", hint: "Chats busy right now." },
  {
    group: "deploy",
    label: "Waiting on deploy",
    hint: "Live test sheets whose change isn't merged yet. Each comes back to your queue once it is.",
  },
  {
    group: "waiting",
    label: "Waiting on something",
    hint: "A fix, a build, a blocker, your results being worked on, or a date.",
  },
  {
    group: "wrapup",
    label: "To wrap up",
    hint: "Shipped: the chat closes the item and tidies up.",
  },
  { group: "finished", label: "Finished", hint: "Done for now, nothing asked of you." },
];

const WAITING_NEXT = /^\s*(?:waiting|parked|blocked|on hold|paused|until\b|after\b)/i;

/** The group of a row that isn't Rigo's, from its badge and what it says it's doing. */
export function behindGroup(entry: {
  readonly badge: string;
  readonly ask?: string | undefined;
  readonly fold?: string | undefined;
}): BehindGroup {
  if (entry.fold === "deploy") return "deploy";
  if (entry.badge === "Working") return "working";
  if (entry.badge === "Merged" || /^Already in main/.test(entry.ask ?? "")) return "wrapup";
  if (entry.badge === "Finished" || entry.badge === "Read") {
    return WAITING_NEXT.test(entry.ask ?? "") ? "waiting" : "finished";
  }
  return "waiting";
}
