/** Fleet fork: which phone tab a screen belongs to; null when none does (a draft, say). */
export type PhoneTab = "now" | "answer" | "repos" | "items" | "chat";

/** The phone's own Items tab, so an item no longer opens under Chats. */
export const PHONE_ITEMS_TAB_FLAG = "d3343156e573-ok";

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

/**
 * One home: Home is the home's address; Repos is the repo pages. The highlight follows the
 * route alone, matched by its pattern (the drawer lights none), and only /<environment>/<thread>
 * is Chat (not /a/<id> or a repo page). With `itemsTab` Work Items light Items, not Chat.
 */
export function phoneTab(pathname: string, itemsTab = false): PhoneTab | null {
  const parts = pathname.split("/").filter(Boolean);
  if (pathname === "/hub/overview") return "now";
  if (pathname === "/hub/answer") return "answer";
  if (parts[0] === "repos" && parts.length >= 2) return "repos";
  if (pathname === "/hub/repos") return "repos";
  if (pathname === "/hub/items") return itemsTab ? "items" : "chat";
  if (pathname === "/hub/chats") return "chat";
  if (isChatAddress(pathname)) return "chat";
  return null;
}

/** A chat's own page: /$environmentId/$threadId, or a linked machine's /linked/$via/$env/$thread. */
export function isChatAddress(pathname: string): boolean {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 2 && !NOT_A_CHAT.has(parts[0]!)) return true;
  return parts.length === 4 && parts[0] === "linked";
}
