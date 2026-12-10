/** Fleet fork: which phone tab a screen belongs to; null when none does (a draft, say). */
export type PhoneTab = "now" | "answer" | "repos" | "chat";

/**
 * #95's one home: Home is the home's address; Repos is the left panel's repo list. With `rules`
 * the highlight follows the route alone: the drawer no longer lights Home, the retired
 * addresses are gone, and only /<environment>/<thread> is Chat (not /a/<id> or a repo page).
 */
export function phoneTab(
  pathname: string,
  nowListOpen: boolean,
  reposListOpen = false,
  rules = false,
): PhoneTab | null {
  if (reposListOpen) return "repos";
  if (rules) {
    if (pathname === "/hub/overview") return "now";
    if (pathname === "/hub/answer") return "answer";
    if (pathname.startsWith("/repos/")) return "repos";
    if (pathname === "/hub/items") return "chat";
    const parts = pathname.split("/").filter(Boolean);
    if (
      parts.length === 2 &&
      !["hub", "draft", "settings", "linked", "a", "repos"].includes(parts[0]!)
    )
      return "chat";
    return null;
  }
  if (nowListOpen || pathname === "/hub/now" || pathname === "/hub/overview") return "now";
  if (pathname === "/hub/answer") return "answer";
  if (pathname.startsWith("/hub/repos") || pathname.startsWith("/repos/")) return "repos";
  // A chat's Work Items (#8) belong with the chat.
  if (pathname === "/hub/items") return "chat";
  // A chat is /<environment>/<thread>; drafts, the hub's other pages and settings are not.
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 2 && !["hub", "draft", "settings", "linked"].includes(parts[0]!))
    return "chat";
  return null;
}
