import { workspaceAreaProps } from "../lib/workspaceFocus";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isElectron } from "../env";
import { NoProjectsHero } from "../components/NoProjectsHero";
import { sortScopedProjectsForSidebar } from "../components/Sidebar.logic";
import { Button } from "../components/ui/button";
import { HostedEmptyState } from "../components/HostedEmptyState";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset, useSidebarMobile } from "../components/ui/sidebar";
import { useItemsHome } from "../fleet/home/itemsHomeData";
import { ONE_HOME_FLAG } from "../fleet/homeForwards";
import { lastOpenedChat } from "../fleet/opening/lastOpenedChat";
import { useReleaseFlag } from "../fleet/releaseFlags";
import { useFleetSidebarView } from "../fleet/sidebar/FleetSidebar";
import { buildThreadRouteParams } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import {
  readProject,
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useVisibleThreadShells,
} from "../state/entities";
import { useEnvironments } from "../state/environments";

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <IndexDraftLanding />;
}

function IndexDraftLanding() {
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const handleNewThread = useNewThreadHandler();
  const router = useRouter();
  // Read at effect time; this page can stay mounted while the router is already navigating away.
  const isStillOnIndex = useEffectEvent(() => router.state.location.pathname === "/");
  const startedAttemptRef = useRef<number | null>(null);
  const [startState, setStartState] = useState({ failed: false, retryRequest: 0 });
  const navigate = useNavigate();
  const visits = useUiStateStore((state) => state.threadLastVisitedAtById);
  const lastChat = lastOpenedChat(threads, visits);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { setView } = useFleetSidebarView();
  const [waited, setWaited] = useState(false);
  // On the hub's web app, T3 opens on the home screen: where you stand (#16). With #95's one
  // home the phone opens there too, on the same list; before it, the phone opens its last chat.
  const hubHome = useItemsHome();
  const oneHome = useReleaseFlag(ONE_HOME_FLAG);
  const onHubHome = (oneHome || !isMobile) && hubHome !== null;

  // Fleet fork: give the chat list a moment to load before falling back to a new draft.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a one-shot timer held until unmount that ends the wait for the chat list
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), 2000);
    return () => window.clearTimeout(timer);
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fleet fork: open the last chat (and the Now list on a phone) instead of a new draft
  useEffect(() => {
    if (!isStillOnIndex()) return;
    if (onHubHome) {
      void navigate({ to: "/hub/$page", params: { page: "overview" }, replace: true });
      return;
    }
    // Where the home opens, give the hub a moment to answer before falling back to the last chat.
    if (lastChat === null || ((!isMobile || oneHome) && !waited)) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(lastChat.environmentId, lastChat.id)),
      replace: true,
    }).then(() => {
      // Opened after the move: a route change closes the phone's menu.
      if (!isMobile || oneHome) return;
      setView("now");
      setOpenMobile(true);
    });
  }, [isMobile, lastChat, navigate, oneHome, onHubHome, setOpenMobile, setView, waited]);

  const mostRecentProject =
    sortScopedProjectsForSidebar(
      projects.filter((project) => project.archivedAt == null),
      threads,
      "updated_at",
    )[0] ?? null;
  const attempt = startState.retryRequest;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts a draft thread in the most recent project and navigates to it while still on the index
  useEffect(() => {
    // Starting a draft after the user has left would replace the page they picked.
    if (
      onHubHome ||
      lastChat !== null ||
      (!bootstrapped && !waited) ||
      mostRecentProject === null ||
      startedAttemptRef.current === attempt ||
      !isStillOnIndex()
    ) {
      return;
    }
    const projectRef = scopeProjectRef(mostRecentProject.environmentId, mostRecentProject.id);
    if (readProject(projectRef) === null) {
      return;
    }
    startedAttemptRef.current = attempt;
    void handleNewThread(projectRef, { replace: true })
      .then((opened) => {
        if (opened === null) {
          setStartState((state) => ({ ...state, retryRequest: state.retryRequest + 1 }));
        }
      })
      .catch(() => {
        setStartState((state) => ({ ...state, failed: true }));
      });
  }, [attempt, bootstrapped, handleNewThread, lastChat, mostRecentProject, onHubHome, waited]);

  if (mostRecentProject !== null) {
    return startState.failed ? (
      <DraftStartError
        onRetry={() => {
          setStartState((state) => ({
            failed: false,
            retryRequest: state.retryRequest + 1,
          }));
        }}
      />
    ) : null;
  }
  // A pending environment cannot prove the workspace is empty.
  return bootstrapped ? <NoProjectsHero /> : null;
}

function DraftStartError({ onRetry }: { readonly onRetry: () => void }) {
  const gt = useGT();
  const contentArea = workspaceAreaProps("home", 1, gt("Home", { $context: "the home screen" }));
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>
            <T>Couldn’t start a new thread</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>The project is still available. Try opening the draft again.</T>
          </EmptyDescription>
          <div className="mt-5 flex justify-center">
            <Button size="sm" onClick={onRetry}>
              <RefreshIcon size="md" />
              <T>Try again</T>
            </Button>
          </div>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});
