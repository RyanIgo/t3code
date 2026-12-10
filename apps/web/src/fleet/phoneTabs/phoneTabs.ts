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
  if (rules) return routeTab(pathname);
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

/** The app's own top-level pages; any other two-part address is a chat. */
const NOT_A_CHAT = new Set([
  "a",
  "approve-agent",
  "connect",
  "connect-agent",
  "draft",
  "guest",
  "hub",
  "issues",
  "linked",
  "new",
  "pair",
  "projects",
  "pull-requests",
  "repos",
  "settings",
  "threads",
  "usage",
  "workflows",
]);

/** With the rules: the tab is the route's alone, matched by its pattern (the drawer lights none). */
function routeTab(pathname: string): PhoneTab | null {
  const parts = pathname.split("/").filter(Boolean);
  if (pathname === "/hub/overview") return "now";
  if (pathname === "/hub/answer") return "answer";
  if (parts[0] === "repos" && parts.length >= 2) return "repos";
  if (pathname === "/hub/items") return "chat";
  // /$environmentId/$threadId, or a linked machine's /linked/$via/$environment/$thread.
  if (parts.length === 2 && !NOT_A_CHAT.has(parts[0]!)) return "chat";
  if (parts.length === 4 && parts[0] === "linked") return "chat";
  return null;
}
