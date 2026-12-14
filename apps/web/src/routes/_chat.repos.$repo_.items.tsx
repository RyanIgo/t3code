import { createFileRoute } from "@tanstack/react-router";

import { RepoItemsAddressPage } from "../fleet/repoItems/RepoItemsPage";
import { parseRepoItemsSearch } from "../fleet/repoItems/repoItemsData";

function RepoItemsRoute() {
  const { repo } = Route.useParams();
  const search = Route.useSearch();
  return <RepoItemsAddressPage name={repo} item={null} search={search} />;
}

/** a repo's Work Items on a page of its own, /repos/<name>/items. */
export const Route = createFileRoute("/_chat/repos/$repo_/items")({
  validateSearch: parseRepoItemsSearch,
  component: RepoItemsRoute,
});
