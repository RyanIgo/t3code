import type { FleetHubSearch } from "./FleetHubPage";

/**
 * #95 choice 1: the desktop home is the one home. The phone's Now page, the Classic home and the
 * Repos board as a page of its own (#99: on the phone too) retire; their old addresses open the home instead, so
 * bookmarks, notifications and past chat messages still land. A Repos-board link that names a
 * repo is left alone: the repo page's own forward (#95 repo address) takes it. Null: no forward.
 */
export function homeForward(page: string, search: FleetHubSearch): FleetHubSearch | null {
  if (page === "now") return {};
  if (page === "overview" && search.view === "classic" && !search.path) {
    const { view: _classic, ...rest } = search;
    return rest;
  }
  // #99: the Repos page retired everywhere; only a link naming a repo page is left to forward.
  if (page === "repos" && !search.path?.startsWith("/fleet/project?")) return {};
  return null;
}
