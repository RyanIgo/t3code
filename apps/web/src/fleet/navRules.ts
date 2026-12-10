import { useReleaseFlag } from "./releaseFlags";

/**
 * Fleet fork: one way to move around, the same on the phone and the computer (rules R5-R9). Every change rides on this flag; off, each screen behaves as before.
 */
export const NAV_RULES_FLAG = "e3f3815d8433";

/** Whether the sidebar, back and naming rules are on here. */
export function useNavRules(): boolean {
  return useReleaseFlag(NAV_RULES_FLAG);
}

/**
 * Whether the phone hides the floating ☰ on this page. Before, a chat's Work Items and the
 * repo pages hid it (#50, #48); with the rules on, ☰ shows on every page (R5).
 */
export function phoneHidesSidebarButton(pathname: string, rules: boolean): boolean {
  if (rules) return false;
  return pathname === "/hub/items" || pathname === "/hub/repos" || pathname.startsWith("/repos/");
}

/**
 * A chat's Work Items ‹ on the phone. With the rules (R6) it goes to the parent chat, or Home
 * when no machine here has it, and replaces the address so Back never returns to Work Items.
 * Flag off: browser Back, as before.
 */
export function upFromWorkItems(
  history: Pick<TicketHistory, "replace" | "back">,
  chatPath: string | null,
  rules: boolean,
): void {
  if (!rules) return history.back();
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
 * Moves the repo page's ticket panel in the address. Flag off: every move pushes, as before.
 * With the rules (R6) the panel takes one history entry: opening pushes it (marked), moves inside
 * it (list ↔ ticket) replace it, and dismissing steps back off it, so Back never reopens a ticket.
 * A panel opened from a link (no marked entry behind it) is dismissed by replacing.
 */
export function moveTicket(
  history: TicketHistory,
  to: string,
  current: string | null,
  next: string | null,
  rules: boolean,
): void {
  if (!rules) return history.push(to);
  const marked = (history.location.state as Record<string, unknown> | null)?.[SHEET_MARK] === true;
  if (next === null) return marked ? history.back() : history.replace(to);
  if (current === null) return history.push(to, { [SHEET_MARK]: true });
  return history.replace(to, marked ? { [SHEET_MARK]: true } : {});
}

/**
 * What the computer's left column reads from the address, to mark what is open. Before, only
 * the home's own address counted; with the rules a chat's Work Items (/hub/items, drawn by the
 * home) marks its row too.
 */
export function columnSearch<S extends { readonly open?: string }>(
  pathname: string,
  search: S,
  rules: boolean,
): S | Record<string, never> {
  if (pathname === "/hub/overview") return search;
  if (rules && pathname === "/hub/items") return { ...search, open: "items" };
  return {};
}

/**
 * How a panel's Close (Home's right side) changes the address. With the
 * rules it replaces, so Back never reopens what was closed (R6); opening still pushes.
 */
export function historyFor(change: "open" | "close", rules: boolean): "push" | "replace" {
  return rules && change === "close" ? "replace" : "push";
}
