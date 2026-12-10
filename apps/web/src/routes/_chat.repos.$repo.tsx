import { createFileRoute } from "@tanstack/react-router";

import { RepoAddressPage } from "../fleet/RepoAddressPage";

function RepoRoute() {
  const { repo } = Route.useParams();
  return <RepoAddressPage name={repo} ticket={null} />;
}

/** #95: a repo page's one address, /repos/<GitHub repo name>. */
export const Route = createFileRoute("/_chat/repos/$repo")({
  component: RepoRoute,
});
