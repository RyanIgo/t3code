import { createFileRoute } from "@tanstack/react-router";

import { RepoItemsAddressPage } from "../fleet/repoItems/RepoItemsPage";
import { itemNumberOf, parseRepoItemsSearch } from "../fleet/repoItems/repoItemsData";

function RepoItemRoute() {
  const { repo, item } = Route.useParams();
  const search = Route.useSearch();
  return <RepoItemsAddressPage name={repo} item={itemNumberOf(item)} search={search} />;
}

/** one item open on a repo's Work Items page, /repos/<name>/items/<n>. */
export const Route = createFileRoute("/_chat/repos/$repo_/items_/$item")({
  validateSearch: parseRepoItemsSearch,
  component: RepoItemRoute,
});
