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
 * Where ‹ goes on a page with no in-app page behind it (a link opened directly): the parent
 * (R6), here a chat's Work Items → the chat. `canGoBack` is the app's own history, so a fresh tab
 * never leaves the app.
 */
export function backTarget(canGoBack: boolean, rules: boolean): "history" | "parent" {
  return rules && !canGoBack ? "parent" : "history";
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
 * How a panel's Close (Home's right side) or a ticket's dismiss changes the address. With the
 * rules it replaces, so Back never reopens what was closed (R6); opening still pushes.
 */
export function historyFor(change: "open" | "close", rules: boolean): "push" | "replace" {
  return rules && change === "close" ? "replace" : "push";
}
