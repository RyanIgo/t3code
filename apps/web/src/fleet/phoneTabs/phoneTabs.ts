/** Fleet fork: which phone tab a screen belongs to; null when none does (a draft, say). */
export type PhoneTab = "now" | "answer" | "repos" | "chat";

/**
 * #95's one home: the first tab is Home (the home's address, which the old Now forwards to) and
 * Repos is the left panel's repo list, open over whatever page is under it.
 */
export function phoneTab(
  pathname: string,
  nowListOpen: boolean,
  reposListOpen = false,
): PhoneTab | null {
  if (reposListOpen) return "repos";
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
