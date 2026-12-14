import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, FolderGit2Icon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useSidebar } from "~/components/ui/sidebar";
import { useNowMinute } from "~/hooks/useNowMinute";

import type { FleetHubSearch } from "../FleetHubPage";
import { ForYou, useHomeWalk } from "../desktopHome/DesktopHome";
import { rowKey, testKey } from "../desktopHome/desktopHomeData";
import { NeedSheet } from "../phoneNow/NeedSheet";
import { PhoneAlertsCard } from "../phoneNow/PhoneAlerts";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { PhoneMoreMenu } from "./PhoneMoreMenu";
import { ReviewQueue } from "../reviewQueue/ReviewQueue";
import { PhoneTopBar } from "../phoneNow/phoneParts";
import { PhoneSignInCard } from "../signIn/PhoneSignIn";
import { useFleetSidebarView } from "../sidebar/FleetSidebar";
import { PHONE_NEEDS_FLAG, PhoneNeedsList } from "../phoneNeeds/PhoneNeedsList";
import { useReleaseFlag } from "../releaseFlags";

/** Opens the left panel on its repos, which stands in for the retired Repos board (#95). */
export function useOpenReposPanel() {
  const { setView } = useFleetSidebarView();
  const { setOpenMobile } = useSidebar();
  return () => {
    setView("repos");
    setOpenMobile(true);
  };
}

/**
 * Fleet fork (#95 choice 1): the phone's home. The very list the computer's home shows in its
 * left panel (same rows, same order, same number), then Repos ›. A row opens its sheet over the
 * list and lives in the address like the computer's; a Ready-to-test row opens that chat's Work
 * Items. Replaces the phone's Now page.
 */
export function PhoneHome(props: { readonly search: FleetHubSearch }) {
  const { data, chats, chatOf, groups, listed, openKey, show, openByKey } = useHomeWalk(
    props.search,
  );
  const navigate = useNavigate();
  const openRepos = useOpenReposPanel();
  const now = new Date(useNowMinute());
  const [newTicket, setNewTicket] = useState(false);
  const grouped = useReleaseFlag(PHONE_NEEDS_FLAG);
  const working = chats.filter((chat) => chat.status === "working" || chat.status === "preparing");
  const openRow = openKey === null ? null : (listed.find((row) => rowKey(row) === openKey) ?? null);

  const onOpen = (key: string) => {
    const test = data.toTest.find((row) => testKey(row.threadId, row.item.number) === key);
    if (!test) return openByKey(key);
    const env = test.environmentId ?? chatOf(test.threadId)?.environmentId ?? null;
    void navigate({
      to: "/hub/$page",
      params: { page: "items" },
      search: { thread: test.threadId, ...(env ? { env } : {}), item: test.item.number },
    });
  };

  return (
    // No AtComputerProvider: the phone keeps its Phone / Needs a computer tags (#12).
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PhoneTopBar
        title={<h1>Home</h1>}
        detail={`${working.length} chat${working.length === 1 ? "" : "s"} working`}
        end={<PhoneMoreMenu />}
      />
      {/* Room at the end so the last row clears the New ticket button. */}
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-2 pb-24 *:shrink-0">
        <PhoneSignInCard />
        <PhoneAlertsCard />
        {grouped ? (
          <PhoneNeedsList now={now} />
        ) : (
          <ForYou
            groups={groups}
            now={now}
            toTest={data.toTest}
            openKey={openKey}
            onOpen={onOpen}
          />
        )}
        <ReviewQueue phone />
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

      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--fleet-tabbar-height)+0.75rem)] z-30 flex justify-center px-4">
        <button
          type="button"
          onClick={() => setNewTicket(true)}
          className="pointer-events-auto flex h-12 w-full max-w-md cursor-pointer items-center justify-center gap-2 rounded-full bg-primary text-base font-semibold text-primary-foreground shadow-lg active:scale-[0.98]"
        >
          <PlusIcon className="size-5" /> New ticket
        </button>
      </div>

      <NeedSheet row={openRow} now={now} onClose={() => show(null, true)} />
      {newTicket ? <PhoneNewTicket onClose={() => setNewTicket(false)} /> : null}
    </div>
  );
}
