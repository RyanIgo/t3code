import { ArrowLeftIcon, ExternalLinkIcon } from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";

import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbText,
} from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { installFrameLinksInPlace } from "./fleetLinks";
import { installLinkMenu } from "./linkMenu";
import { useReleaseFlag } from "./releaseFlags";

/** Hub pages open full width, with no side panel (they are for reference and response). */
export const HUB_PAGE_FULL_WIDTH_FLAG = "7ff1c3dcbb67";

/** Whether `pathname` is a hub page inside T3 (/a/<id>). */
export function isHubDocumentPath(pathname: string): boolean {
  return /^\/a\/[^/]+\/?$/.test(pathname);
}

/** A hub page id is the hub's short hex id; anything else is not a hub page. */
export function hubDocumentSrc(pageId: string, search: string): string | null {
  if (!/^[0-9a-f]{6,40}$/i.test(pageId)) return null;
  return `/a/${pageId}${search.startsWith("?") ? search : ""}`;
}

/** Own tab: the bare page (?plain), since a top-level /a/<id> visit loads this screen again. */
export function hubDocumentOwnTabSrc(src: string): string {
  return `${src}${src.includes("?") ? "&" : "?"}plain`;
}

/** The page's own title, trimmed; "Hub page" when it has none. */
export function hubDocumentTitle(documentTitle: string | null | undefined): string {
  const title = documentTitle?.trim() ?? "";
  return title.length > 0 ? title : "Hub page";
}

/** Fleet fork: a hub page (test sheet, mockup, report) full width beside the sidebar. */
export function HubDocumentPage(props: { readonly pageId: string; readonly search: string }) {
  const src = hubDocumentSrc(props.pageId, props.search);
  const router = useRouter();
  const [ownTitle, setOwnTitle] = useState<string | null>(null);
  const title = hubDocumentTitle(ownTitle);
  // With no side panel, the header carries the way back.
  const fullWidth = useReleaseFlag(HUB_PAGE_FULL_WIDTH_FLAG);
  return (
    <SidebarInset
      {...workspaceAreaProps("fleet-hub", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="gap-1 border-b">
        {fullWidth ? (
          <Button
            size="xs"
            variant="ghost"
            aria-label="Back"
            onClick={() => {
              if (window.history.length > 1) router.history.back();
              else void router.navigate({ to: "/" });
            }}
          >
            <ArrowLeftIcon />
            Back
          </Button>
        ) : null}
        <WorkspaceBreadcrumb ariaLabel="Hub page" className="flex-1">
          <WorkspaceBreadcrumbItem current>
            <WorkspaceBreadcrumbText>{title}</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        {src ? (
          <Button
            size="xs"
            variant="ghost"
            aria-label="Open in its own tab"
            onClick={() => window.open(hubDocumentOwnTabSrc(src), "_blank", "noopener")}
          >
            <ExternalLinkIcon />
            Own tab
          </Button>
        ) : null}
      </WorkspacePageHeader>
      {src ? (
        // oxlint-disable-next-line react/iframe-missing-sandbox -- the hub's own same-origin page; a sandbox allowing its scripts would protect nothing
        <iframe
          key={src}
          src={src}
          title={title}
          allow="clipboard-write"
          className="min-h-0 w-full flex-1 border-0 bg-background"
          onLoad={(event) => {
            installLinkMenu(event.currentTarget.contentDocument, event.currentTarget);
            // Its links to T3's own pages open in place, whatever their target.
            installFrameLinksInPlace(
              event.currentTarget.contentDocument,
              (to) => router.history.push(to),
              true,
            );
            setOwnTitle(event.currentTarget.contentDocument?.title ?? null);
          }}
        />
      ) : (
        <div className="p-6 text-muted-foreground text-sm">This isn't a hub page address.</div>
      )}
    </SidebarInset>
  );
}
