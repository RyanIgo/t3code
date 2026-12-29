import type { ScopedThreadRef } from "@t3tools/contracts";
import { useLocation, useRouter } from "@tanstack/react-router";

import type { ReviewView } from "../../components/review/reviewWindow";
import { ChatPlaceLine } from "../chatPage/PlaceCrumbs";
import { chatHref } from "../fleetLinks";
import { chatRoleOf } from "../chatRole/chatRole";
import { type ChatRoleType, type RepoTicket, useRepoPage } from "../phoneRepos/phoneReposData";
import { useFleetChat } from "../sidebar/fleetSidebarData";
import { useItemsNotifier } from "../workItems/useItemsNotifier";
import { useWorkItems } from "../workItems/workItemsStore";
import { TicketBar } from "./TicketBar";
import { TicketScreen } from "./TicketScreen";
import { chatTicketRow, namesItem } from "./ticketScreen.logic";

type TicketView = "ticket" | "chat";

/**
 * Fleet fork: how a ticket's chat page shows its ticket. It stands where the Work Item card
 * does, unless the address names an item; the Work Items list folds into the bar's button except
 * beside an item.
 */
export function useTicketPage(input: {
  readonly on: boolean;
  readonly itemsView: boolean;
  readonly threadRef: ScopedThreadRef | null;
  readonly setView: (view: ReviewView) => void;
}) {
  const router = useRouter();
  const item = useLocation({ select: (location) => namesItem(location.searchStr) });
  const { on, itemsView, threadRef, setView } = input;
  return {
    on,
    shown: on && itemsView && !item,
    listFolded: on && !(itemsView && item),
    setView: (view: TicketView) => {
      const href = threadRef ? chatHref(threadRef.threadId, threadRef.environmentId) : undefined;
      if (view === "ticket" && item && href) router.history.push(`${href}?ticket`);
      setView(view === "ticket" ? "items" : "chat");
    },
  };
}

interface BarsProps {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly view: TicketView;
  readonly onView: (view: TicketView) => void;
}

/** The breadcrumb and the ticket's bar, the very same over the ticket and over its chat. */
export function TicketBars(props: BarsProps) {
  const app = useFleetChat(props.threadRef.environmentId, props.threadRef.threadId)?.app ?? null;
  return (
    <>
      <ChatPlaceLine
        environmentId={props.threadRef.environmentId}
        threadId={props.threadRef.threadId}
        title={props.title}
      />
      {app ? <BarOfRepo {...props} app={app} /> : null}
    </>
  );
}

function BarOfRepo(props: BarsProps & { readonly app: string }) {
  const ticket = chatTicketRow(useRepoPage(props.app), props.threadRef.threadId);
  return ticket ? <TicketBar {...props} ticket={ticket} /> : null;
}

/** The ticket screen on its chat's page, with the chat's browser beside it. */
export function TicketPane(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly onView: (view: TicketView) => void;
}) {
  const app = useFleetChat(props.threadRef.environmentId, props.threadRef.threadId)?.app ?? null;
  return (
    <div data-ticket-pane="" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <TicketBars {...props} view="ticket" />
      {app ? <PaneOfRepo app={app} threadRef={props.threadRef} /> : <Loading />}
    </div>
  );
}

const Loading = () => <p className="p-4 text-sm text-muted-foreground">Loading the ticket…</p>;

function PaneOfRepo(props: { readonly app: string; readonly threadRef: ScopedThreadRef }) {
  const page = useRepoPage(props.app);
  const ticket = chatTicketRow(page, props.threadRef.threadId);
  return ticket && page ? (
    <Pane
      ticket={ticket}
      threadRef={props.threadRef}
      role={chatRoleOf(page, props.threadRef.threadId).role}
    />
  ) : (
    <Loading />
  );
}

function Pane(props: {
  readonly ticket: RepoTicket;
  readonly threadRef: ScopedThreadRef;
  readonly role: ChatRoleType | null;
}) {
  // As the Work Items panel does: this window tells the agent of a change when the hub can't.
  const { items, meta } = useWorkItems(props.threadRef.threadId);
  useItemsNotifier(props.threadRef, items, meta, false, props.role);
  return <TicketScreen ticket={props.ticket} threadRef={props.threadRef} phone={false} beside />;
}
