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
  if (entry.badge === "Working" || entry.badge === "Merging") return "working";
  if (entry.badge === "Merged" || /^Already in main/.test(entry.ask ?? "")) return "wrapup";
  if (entry.badge === "Finished" || entry.badge === "Read") {
    return WAITING_NEXT.test(entry.ask ?? "") ? "waiting" : "finished";
  }
  return "waiting";
}

const DAY_MS = 86_400_000;
/** A wait with no movement for this long is stuck: it comes to Rigo's queue. */
const STUCK_MS = DAY_MS;
/** A hot note's planner gets two hours. */
export const HOT_STUCK_MS = 2 * 3_600_000;
/** A sheet nobody touched for this long asks "keep or close?" instead of waiting quietly. */
export const KEEP_OR_CLOSE_MS = 14 * DAY_MS;

/**
 * Where a chat is on what it was handed: working, quiet for less than a day, or stuck (quiet for
 * longer, or no chat at all). Quiet counts from the hand-off or the chat's last turn, whichever
 * came later.
 */
export function chatWait(
  chat: {
    readonly working: boolean;
    readonly needsYou: boolean;
    readonly since: string | null;
  } | null,
  handedAt: string | null | undefined,
  nowMs: number,
  stuckMs: number = STUCK_MS,
): { readonly status: "working" | "idle" | "stuck"; readonly quietMs: number | null } {
  if (!chat) return { status: "stuck", quietMs: null };
  if (chat.working) return { status: "working", quietMs: 0 };
  const last = Math.max(Date.parse(handedAt ?? "") || 0, Date.parse(chat.since ?? "") || 0);
  const quietMs = last > 0 ? nowMs - last : null;
  // A chat asking Rigo something is on his queue as its own row, so it isn't stuck.
  if (chat.needsYou) return { status: "idle", quietMs };
  return { status: quietMs !== null && quietMs > stuckMs ? "stuck" : "idle", quietMs };
}

/** The item numbers a parked next waits for: the "#N" right after until, after, once or when. */
export function parkedOn(next: string): number[] {
  return [...next.matchAll(/\b(?:until|after|once|when)\s+(?:[\w.-]+\s?)?#(\d+)/gi)].map((match) =>
    Number(match[1]),
  );
}

/**
 * A chat's latest move for its row: its last report when that's the newest thing it wrote,
 * otherwise its current next step, with when.
 */
export function lastMove(
  work:
    | {
        readonly next: string | null;
        readonly report?: { readonly at: string; readonly text: string } | undefined;
        readonly updatedAt: string;
      }
    | undefined,
): { readonly at: string; readonly text: string } | null {
  if (!work) return null;
  const firstLine = (text: string) => text.trim().split("\n")[0]?.slice(0, 160) ?? "";
  const report = work.report?.text.trim() ? work.report : null;
  if (report && (Date.parse(report.at) || 0) >= (Date.parse(work.updatedAt) || 0) - 60_000)
    return { at: report.at, text: firstLine(report.text) };
  if (work.next?.trim()) return { at: work.updatedAt, text: firstLine(work.next) };
  return report ? { at: report.at, text: firstLine(report.text) } : null;
}

/** A wait behind the scenes with no move for this long comes to Rigo's queue as Stuck. */
const QUIET_STUCK_MS = 4 * 3_600_000;

/**
 * Whether a row waiting behind the scenes has gone quiet: no move for four hours while its chat
 * isn't working. Past two weeks it's left to the keep-or-close rules instead.
 */
export function quietTooLong(
  entry: {
    readonly badge: string;
    readonly ask?: string | undefined;
    readonly fold?: string | undefined;
    readonly mine: boolean;
    readonly moved?: { readonly at: string | null } | null | undefined;
  },
  working: boolean,
  nowMs: number,
): boolean {
  if (entry.mine || working || behindGroup(entry) !== "waiting") return false;
  const at = Date.parse(entry.moved?.at ?? "");
  if (!at) return false;
  const quiet = nowMs - at;
  return quiet > QUIET_STUCK_MS && quiet < KEEP_OR_CLOSE_MS;
}
