import { useNavigate, useRouter } from "@tanstack/react-router";
import { FolderGit2Icon, HouseIcon, RotateCwIcon } from "lucide-react";
import { HubReadOnlyBanner } from "./HubReadOnlyBanner";
import { useEffect } from "react";

import { Button } from "~/components/ui/button";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";

import { SidebarInset, useSidebar } from "../components/ui/sidebar";
import { DesktopRepoPage } from "./desktopHome/DesktopRepoPage";
import { refreshHubHome, useHubHome, useHubHomeStatus } from "./phoneRepos/phoneReposData";
import { PhoneRepoPage } from "./phoneRepos/PhoneReposPage";
import { ALL_TICKETS, RepoTicketAddress, type RepoTicketState } from "./phoneRepos/RepoTicketPanel";
import { useReleaseFlag } from "./releaseFlags";
import { appForName, repoAddressOf } from "./repoAddress";
import { moveTicket } from "./navRules";
import { TicketAddress } from "./ticketView/TicketAddress";
import { TICKET_SCREEN_FLAG } from "./ticketView/ticketScreen.logic";
import { useOpenReposPanel } from "./phoneHome/PhoneHome";

/**
 * Fleet fork (#95): a repo page at its one address, `/repos/<name>[/tickets/<id>]`. The same page
 * as before (the desktop or phone repo page); the ticket open in its panel is in the path. A name
 * other than the page's own (a title typed by hand) is replaced by the page's address.
 */
export function RepoAddressPage(props: { readonly name: string; readonly ticket: string | null }) {
  const { isMobile } = useSidebar();
  const ticketScreen = useReleaseFlag(TICKET_SCREEN_FLAG);
  const repos = useHubHome().repos;
  const { loaded, error } = useHubHomeStatus();
  const router = useRouter();
  const app = appForName(repos, props.name);
  const own = app ? repoAddressOf(repos, app, props.ticket) : null;
  const forward = loaded && own && own !== router.state.location.pathname ? own : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replaces the address once the repo list says which one is the page's own
  useEffect(() => {
    if (forward) router.history.replace(forward);
  }, [forward, router]);

  const ticket: RepoTicketState = [
    props.ticket,
    (next) => {
      if (!app) return;
      // The panel takes one history entry, so Back never reopens a dismissed ticket.
      moveTicket(router.history, repoAddressOf(repos, app, next), props.ticket, next);
    },
  ];
  const body =
    app && !forward ? (
      <RepoTicketAddress.Provider value={ticket}>
        {ticketScreen && props.ticket && props.ticket !== ALL_TICKETS ? (
          <TicketAddress key={props.ticket} app={app} id={props.ticket} phone={isMobile} />
        ) : isMobile ? (
          <PhoneRepoPage key={app} app={app} />
        ) : (
          <DesktopRepoPage key={app} app={app} />
        )}
      </RepoTicketAddress.Provider>
    ) : loaded && !forward ? (
      <RepoProblem message={`No repo page is called “${props.name}”.`} />
    ) : !loaded && error ? (
      <RepoProblem
        message={`Can't read the hub's list of repos (${error}).`}
        onRetry={() => void refreshHubHome()}
      />
    ) : (
      <div className="p-6 text-muted-foreground text-sm">Opening the repo page…</div>
    );
  return (
    <SidebarInset
      {...workspaceAreaProps("fleet-hub", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {body}
    </SidebarInset>
  );
}

/**
 * A repo address that can't show its page (no such repo, or the repo list won't load): still a
 * page, with its heading and the ways on (R8), and Retry when the list failed.
 */
function RepoProblem(props: { readonly message: string; readonly onRetry?: () => void }) {
  const navigate = useNavigate();
  const { isMobile, setOpen } = useSidebar();
  const openReposPanel = useOpenReposPanel();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <WorkspacePageHeader electron={isElectron} className="border-b">
        <h1 className="min-w-0 flex-1 truncate text-base font-semibold">Repos</h1>
      </WorkspacePageHeader>
      <HubReadOnlyBanner />
      <div className="flex flex-col gap-3 p-6">
        <p className="text-sm text-muted-foreground">{props.message}</p>
        <div className="flex gap-2">
          {props.onRetry ? (
            <Button size="sm" variant="outline" onClick={props.onRetry}>
              <RotateCwIcon /> Retry
            </Button>
          ) : null}
          <Button
            size="sm"
            onClick={() => void navigate({ to: "/hub/$page", params: { page: "overview" } })}
          >
            <HouseIcon /> Home
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => (isMobile ? openReposPanel() : setOpen(true))}
          >
            <FolderGit2Icon /> Repos
          </Button>
        </div>
      </div>
    </div>
  );
}
