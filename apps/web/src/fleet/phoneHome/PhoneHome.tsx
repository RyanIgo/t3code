import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, FolderGit2Icon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useSidebar } from "~/components/ui/sidebar";

import type { FleetHubSearch } from "../FleetHubPage";
import { useHomeWalk } from "../desktopHome/DesktopHome";
import { rowKey } from "../desktopHome/desktopHomeData";
import { NeedSheet } from "../phoneNow/NeedSheet";
import { PhoneAlertsCard } from "../phoneNow/PhoneAlerts";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { MeList } from "../meList/MeList";
import { PhoneMoreMenu } from "./PhoneMoreMenu";
import { ReviewQueue } from "../reviewQueue/ReviewQueue";
import { PhoneTopBar } from "../phoneNow/phoneParts";
import { usePhoneFixes } from "../phoneTabs/phoneFixes";
import { PhoneSignInCard } from "../signIn/PhoneSignIn";
import { useFleetSidebarView } from "../sidebar/FleetSidebar";
import { useScreenNow } from "../useScreenNow";
import { LESSONS_FLAG } from "../itemView/Testing";
import { useReleaseFlag } from "../releaseFlags";

/**
 * Opens the left panel on its repos, which stands in for the retired Repos board. With the
 * phone fixes on, the phone has a Repos page of its own instead, and nothing opens the panel.
 */
export function useOpenReposPanel() {
  const { setView } = useFleetSidebarView();
  const { isMobile, setOpenMobile } = useSidebar();
  const navigate = useNavigate();
  const page = usePhoneFixes() && isMobile;
  return () => {
    if (page) {
      setOpenMobile(false);
      void navigate({ to: "/hub/$page", params: { page: "repos" } });
      return;
    }
    setView("repos");
    setOpenMobile(true);
  };
}

/**
 * Fleet fork: the phone's home. Needs you grouped by chat then work item, For your review,
 * then Repos ›. A row named in the home's address opens its sheet over the list, like the
 * computer's. Replaces the phone's Now page.
 */
export function PhoneHome(props: { readonly search: FleetHubSearch }) {
  const { chats, listed, openKey, show, me } = useHomeWalk(props.search);
  const openRepos = useOpenReposPanel();
  const now = useScreenNow();
  const [newTicket, setNewTicket] = useState(false);
  // Your turn carries reviews and sketches itself, so the review queue leaves.
  const lessons = useReleaseFlag(LESSONS_FLAG);
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  const openRow = openKey === null ? null : (listed.find((row) => rowKey(row) === openKey) ?? null);

  return (
    // No AtComputerProvider: the phone keeps its Phone / Needs a computer tags (#12).
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PhoneTopBar
        title={<h1>Home</h1>}
        detail={`${working.length} chat${working.length === 1 ? "" : "s"} working`}
        end={
          <>
            <button
              type="button"
              aria-label="New ticket"
              onClick={() => setNewTicket(true)}
              className="flex size-11 cursor-pointer items-center justify-center rounded-full text-primary hover:bg-muted active:bg-muted"
            >
              <PlusIcon className="size-6" />
            </button>
            <PhoneMoreMenu />
          </>
        }
      />
      {/* No padding at the top: the Me list's pinned lines would stop below it. */}
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto bg-inherit px-4 pb-6 *:shrink-0 *:first:mt-2">
        <PhoneSignInCard />
        <PhoneAlertsCard />
        <MeList computer={false} rows={me.rows} snoozedRows={me.snoozedRows} />
        {lessons ? null : <ReviewQueue phone />}
        <button
          type="button"
          onClick={openRepos}
          className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-left active:bg-muted"
        >
          <FolderGit2Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-base font-semibold">Repos</span>
          <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </div>

      <NeedSheet row={openRow} now={now} onClose={() => show(null, true)} />
      {newTicket ? <PhoneNewTicket onClose={() => setNewTicket(false)} /> : null}
    </div>
  );
}
