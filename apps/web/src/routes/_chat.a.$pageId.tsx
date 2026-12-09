import { createFileRoute } from "@tanstack/react-router";

import { HubDocumentPage } from "../fleet/HubDocumentPage";

/**
 * Fleet fork: a hub page (/a/<id>: test sheets, mockups, reports) opened inside T3, from an item
 * or a chat. Without this route T3 showed "Page not found" for it.
 */
function HubDocumentRoute() {
  const { pageId } = Route.useParams();
  return <HubDocumentPage pageId={pageId} search={window.location.search} />;
}

export const Route = createFileRoute("/_chat/a/$pageId")({
  component: HubDocumentRoute,
});
