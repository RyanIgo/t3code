import { useRouter } from "@tanstack/react-router";

import { useHubHome } from "../phoneRepos/phoneReposData";
import { repoItemsAddressOf, type RepoItemsShow } from "./repoItemsData";

/** Links to a repo's Work Items page. */
export function useRepoItemsLinks() {
  const repos = useHubHome().repos;
  const router = useRouter();
  const href = (app: string, show?: RepoItemsShow): string =>
    repoItemsAddressOf(repos, app, null, show ? { show } : {});
  const open = (app: string, show?: RepoItemsShow) => router.history.push(href(app, show));
  return { href, open };
}
