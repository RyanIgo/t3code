import { createFileRoute } from "@tanstack/react-router";

import { FleetHubPage } from "../fleet/FleetHubPage";

function FleetHubRoute() {
  const { page } = Route.useParams();
  return <FleetHubPage page={page} />;
}

export const Route = createFileRoute("/_chat/hub/$page")({
  component: FleetHubRoute,
});
