import { createFileRoute } from "@tanstack/react-router";

import { FleetHubPage, fleetHubSearch } from "../fleet/FleetHubPage";

function FleetHubRoute() {
  const { page } = Route.useParams();
  const search = Route.useSearch();
  return <FleetHubPage page={page} search={search} />;
}

export const Route = createFileRoute("/_chat/hub/$page")({
  validateSearch: fleetHubSearch,
  component: FleetHubRoute,
});
