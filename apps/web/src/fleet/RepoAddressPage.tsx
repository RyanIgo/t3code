import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { workspaceAreaProps } from "~/lib/workspaceFocus";

import { SidebarInset, useSidebar } from "../components/ui/sidebar";
import { DesktopRepoPage } from "./desktopHome/DesktopRepoPage";
import { useHubHome, useHubHomeStatus } from "./phoneRepos/phoneReposData";
import { PhoneRepoPage } from "./phoneRepos/PhoneReposPage";
import { RepoTicketAddress, type RepoTicketState } from "./phoneRepos/RepoTicketPanel";
import { useReleaseFlag } from "./releaseFlags";
import { appForName, legacyRepoHref, REPO_ADDRESS_FLAG, repoAddressOf } from "./repoAddress";

/**
 * Fleet fork (#95): a repo page at its one address, `/repos/<name>[/tickets/<id>]`. The same page
 * as before (the desktop or phone repo page); the ticket open in its panel is in the path. A name
 * other than the page's own (a title typed by hand) is replaced by the page's address; with the
 * flag off the address forwards to the hub's older one.
 */
export function RepoAddressPage(props: { readonly name: string; readonly ticket: string | null }) {
  const { isMobile } = useSidebar();
  const on = useReleaseFlag(REPO_ADDRESS_FLAG);
  const repos = useHubHome().repos;
  const { loaded, error } = useHubHomeStatus();
  const router = useRouter();
  const app = appForName(repos, props.name);
  const own = app ? repoAddressOf(repos, app, props.ticket) : null;
  const forward = !loaded
    ? null
    : !on
      ? legacyRepoHref(app ?? props.name, props.ticket)
      : own && own !== router.state.location.pathname
        ? own
        : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replaces the address once the repo list says which one is the page's own
  useEffect(() => {
    if (forward) router.history.replace(forward);
  }, [forward, router]);

  const ticket: RepoTicketState = [
    props.ticket,
    (next) => {
      if (app) router.history.push(repoAddressOf(repos, app, next));
    },
  ];
  const body =
    app && !forward ? (
      <RepoTicketAddress.Provider value={ticket}>
        {isMobile ? <PhoneRepoPage key={app} app={app} /> : <DesktopRepoPage key={app} app={app} />}
      </RepoTicketAddress.Provider>
    ) : (
      <div className="p-6 text-muted-foreground text-sm">
        {forward
          ? "Opening the repo page…"
          : !loaded
            ? error
              ? `Can't read the hub's list of repos (${error}); trying again.`
              : "Opening the repo page…"
            : `No repo page is called “${props.name}”.`}
      </div>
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
