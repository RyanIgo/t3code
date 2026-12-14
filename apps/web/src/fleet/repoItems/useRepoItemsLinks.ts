import { useRouter } from "@tanstack/react-router";

import { useHubHome } from "../phoneRepos/phoneReposData";
import { useReleaseFlag } from "../releaseFlags";
import { REPO_ITEMS_FLAG, repoItemsAddressOf, type RepoItemsShow } from "./repoItemsData";

/**
 * links to a repo's Work Items page. `on` is the page's release flag: off, the entry points
 * keep their pop-ups as before.
 */
export function useRepoItemsLinks() {
  const on = useReleaseFlag(REPO_ITEMS_FLAG);
  const repos = useHubHome().repos;
  const router = useRouter();
  const href = (app: string, show?: RepoItemsShow): string =>
    repoItemsAddressOf(repos, app, null, show ? { show } : {});
  const open = (app: string, show?: RepoItemsShow) => router.history.push(href(app, show));
  return { on, href, open };
}
