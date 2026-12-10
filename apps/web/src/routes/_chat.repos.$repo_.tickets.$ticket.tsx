import { createFileRoute } from "@tanstack/react-router";

import { RepoAddressPage } from "../fleet/RepoAddressPage";

function RepoTicketRoute() {
  const { repo, ticket } = Route.useParams();
  return <RepoAddressPage name={repo} ticket={/^[\w-]{1,40}$/.test(ticket) ? ticket : null} />;
}

/** #95: a repo page with a ticket ("all" for the list) open in its panel. */
export const Route = createFileRoute("/_chat/repos/$repo_/tickets/$ticket")({
  component: RepoTicketRoute,
});
