// #99: the hub's own Repos, repo and Machines pages retired for T3's screens. Their old
// addresses (bookmarks, notifications, past chat messages) forward to the T3 screen instead.

/** Where a retired hub page's address goes now, or null when the path isn't one of them. */
export function retiredPageForward(pathname, search = "") {
  if (pathname === "/fleet/repos") return "/hub/overview";
  if (pathname === "/fleet/machines") return "/hub/machines";
  if (pathname !== "/fleet/project") return null;
  // The repo page: T3's home turns `open=repo:<app>` into /repos/<name>. The browser keeps a
  // bookmark's #ticket-<id> across this redirect, and T3's home opens that ticket.
  const app = new URLSearchParams(search).get("app")?.trim();
  return app ? `/hub/overview?open=${encodeURIComponent(`repo:${app}`)}` : "/hub/overview";
}
