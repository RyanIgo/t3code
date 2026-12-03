/** Fleet fork: which phone tab a screen belongs to; null when none does (a draft, say). */
export type PhoneTab = "now" | "repos" | "chat" | "more";

const MORE = [
  "/pull-requests",
  "/issues",
  "/usage",
  "/settings",
  "/hub/machines",
  "/hub/scheduled",
];

export function phoneTab(pathname: string, nowListOpen: boolean): PhoneTab | null {
  if (nowListOpen) return "now";
  if (pathname.startsWith("/hub/repos")) return "repos";
  if (MORE.some((path) => pathname === path || pathname.startsWith(`${path}/`))) return "more";
  // A chat is /<environment>/<thread>; drafts, the hub's other pages and settings are not.
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 2 && !["hub", "draft", "settings", "linked"].includes(parts[0]!))
    return "chat";
  return null;
}
