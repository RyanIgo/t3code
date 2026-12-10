import { useRouter } from "@tanstack/react-router";

import { useHubHome } from "./phoneRepos/phoneReposData";
import { repoAddressOf } from "./repoAddress";

/** #95: the address of a repo page (and a ticket on it), `/repos/<name>`. Needs no router. */
export function useRepoHref() {
  const repos = useHubHome().repos;
  const href = (app: string, ticket?: string | null): string => repoAddressOf(repos, app, ticket);
  return { href };
}

/** useRepoHref, plus opening the page in place. */
export function useRepoLinks() {
  const { href } = useRepoHref();
  const router = useRouter();
  const open = (app: string, ticket?: string | null, replace = false) => {
    if (replace) router.history.replace(href(app, ticket));
    else router.history.push(href(app, ticket));
  };
  return { href, open };
}
