import { ChevronRightIcon, FolderGit2Icon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { useSidebar } from "~/components/ui/sidebar";
import { cn } from "~/lib/utils";

import type { FleetHubSearch } from "../FleetHubPage";
import { useHomeWalk } from "../desktopHome/DesktopHome";
import { rowKey } from "../desktopHome/desktopHomeData";
import { NeedSheet } from "../phoneNow/NeedSheet";
import { PhoneAlertsCard } from "../phoneNow/PhoneAlerts";
import { PhoneNewTicket } from "../phoneNow/PhoneNewTicket";
import { PhoneMoreMenu } from "./PhoneMoreMenu";
import { ReviewQueue } from "../reviewQueue/ReviewQueue";
import { PhoneTopBar } from "../phoneNow/phoneParts";
import { PhoneSignInCard } from "../signIn/PhoneSignIn";
import { useFleetSidebarView } from "../sidebar/FleetSidebar";
import { PhoneNeedsList } from "../phoneNeeds/PhoneNeedsList";
import { PHONE_CLEAN_FLAG } from "../phoneClean";
import { PHONE_FIXES_FLAG } from "../phoneFixes";
import { usePhoneTyping } from "../phoneTabs/usePhoneTyping";
import { useReleaseFlag } from "../releaseFlags";
import { useScreenNow } from "../useScreenNow";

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
 * Fleet fork: the phone's home. Needs you grouped by chat then work item, For your review,
 * then Repos ›. A row named in the home's address opens its sheet over the list, like the
 * computer's. Replaces the phone's Now page.
 */
export function PhoneHome(props: { readonly search: FleetHubSearch }) {
  const { chats, listed, openKey, show } = useHomeWalk(props.search);
  const openRepos = useOpenReposPanel();
  const now = useScreenNow();
  const [newTicket, setNewTicket] = useState(false);
  const phoneFixes = useReleaseFlag(PHONE_FIXES_FLAG);
  const clean = useReleaseFlag(PHONE_CLEAN_FLAG);
  const typing = usePhoneTyping();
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
            {clean ? (
              <button
                type="button"
                aria-label="New ticket"
                onClick={() => setNewTicket(true)}
                className="flex size-11 cursor-pointer items-center justify-center rounded-full text-primary hover:bg-muted active:bg-muted"
              >
                <PlusIcon className="size-6" />
              </button>
            ) : null}
            <PhoneMoreMenu />
          </>
        }
      />
      {/* Without the + at the top, room at the end so the last row clears the New ticket button. */}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-2 *:shrink-0",
          clean ? "pb-6" : "pb-24",
        )}
      >
        <PhoneSignInCard />
        <PhoneAlertsCard />
        <PhoneNeedsList now={now} />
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

      {clean ? null : (
        <div
          hidden={phoneFixes && typing}
          className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--fleet-tabbar-height)+0.75rem)] z-30 flex justify-center px-4 [&[hidden]]:hidden"
        >
          <button
            type="button"
            onClick={() => setNewTicket(true)}
            className="pointer-events-auto flex h-12 w-full max-w-md cursor-pointer items-center justify-center gap-2 rounded-full bg-primary text-base font-semibold text-primary-foreground shadow-lg active:scale-[0.98]"
          >
            <PlusIcon className="size-5" /> New ticket
          </button>
        </div>
      )}

      <NeedSheet row={openRow} now={now} onClose={() => show(null, true)} />
      {newTicket ? <PhoneNewTicket onClose={() => setNewTicket(false)} /> : null}
    </div>
  );
}
