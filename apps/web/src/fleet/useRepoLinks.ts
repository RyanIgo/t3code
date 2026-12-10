import { useRouter } from "@tanstack/react-router";

import { useHubHome } from "./phoneRepos/phoneReposData";
import { useReleaseFlag } from "./releaseFlags";
import { legacyRepoHref, REPO_ADDRESS_FLAG, repoAddressOf } from "./repoAddress";

/**
 * #95: the address of a repo page (and a ticket on it), so every link uses one: `/repos/<name>`
 * while the flag is on, the hub's older address while it is off. Needs no router.
 */
export function useRepoHref() {
  const on = useReleaseFlag(REPO_ADDRESS_FLAG);
  const repos = useHubHome().repos;
  const href = (app: string, ticket?: string | null): string =>
    on ? repoAddressOf(repos, app, ticket) : legacyRepoHref(app, ticket);
  return { on, href };
}

/** useRepoHref, plus opening the page in place. */
export function useRepoLinks() {
  const { on, href } = useRepoHref();
  const router = useRouter();
  const open = (app: string, ticket?: string | null, replace = false) => {
    if (replace) router.history.replace(href(app, ticket));
    else router.history.push(href(app, ticket));
  };
  return { on, href, open };
}
