/**
 * Fleet fork: one way to move around, the same on the phone and the computer (rules R5-R9).
 */

/**
 * A chat's Work Items ‹ on the phone (R6): goes to the parent chat, or Home when no machine here
 * has it, and replaces the address so Back never returns to Work Items.
 */
export function upFromWorkItems(
  history: Pick<TicketHistory, "replace">,
  chatPath: string | null,
): void {
  history.replace(chatPath ?? "/hub/overview");
}

/** History state on the entry a repo page's ticket panel pushed when it opened. */
const SHEET_MARK = "fleetTicketSheet";

/** The bits of TanStack's RouterHistory a ticket move needs (a memory history in tests). */
export interface TicketHistory {
  readonly location: { readonly state: unknown };
  push(path: string, state?: Record<string, unknown>): void;
  replace(path: string, state?: Record<string, unknown>): void;
  back(): void;
}

/**
 * Moves the repo page's ticket panel in the address (R6). The panel takes one history entry:
 * opening pushes it (marked), moves inside it (list ↔ ticket) replace it, and dismissing steps
 * back off it, so Back never reopens a ticket. A panel opened from a link (no marked entry behind
 * it) is dismissed by replacing.
 */
export function moveTicket(
  history: TicketHistory,
  to: string,
  current: string | null,
  next: string | null,
): void {
  const marked = (history.location.state as Record<string, unknown> | null)?.[SHEET_MARK] === true;
  if (next === null) return marked ? history.back() : history.replace(to);
  if (current === null) return history.push(to, { [SHEET_MARK]: true });
  return history.replace(to, marked ? { [SHEET_MARK]: true } : {});
}

/**
 * What the computer's left column reads from the address, to mark what is open: the home's own
 * address, and a chat's Work Items (/hub/items, drawn by the home) marks its row too.
 */
export function columnSearch<S extends { readonly open?: string }>(
  pathname: string,
  search: S,
): S | Record<string, never> {
  if (pathname === "/hub/overview") return search;
  if (pathname === "/hub/items") return { ...search, open: "items" };
  return {};
}

/**
 * How a panel's Close (Home's right side) changes the address: it replaces, so Back never
 * reopens what was closed (R6); opening still pushes.
 */
export function historyFor(change: "open" | "close"): "push" | "replace" {
  return change === "close" ? "replace" : "push";
}
