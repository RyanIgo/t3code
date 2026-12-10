import { ListChecksIcon } from "lucide-react";
import { useState } from "react";

import { useOneAddress } from "~/components/review/reviewWindow";
import { MenuItem } from "~/components/ui/menu";
import { useSidebar } from "~/components/ui/sidebar";
import { observeResize } from "~/lib/observeResize";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useVisibleThreadShells } from "~/state/entities";

import { OpenNeedLink } from "../needs/OpenNeedLink";
import { type ChatTicket, chatTicketOf, type RepoLineParts, repoLineParts } from "./chatTicket";
import { ChatTicketChip } from "./ChatTicketPanel";
import { isChatPopup } from "../chatPopup/chatPopupMode";
import { chatRoleOf } from "../chatRole/chatRole";
import { ChatRoleLine } from "../chatRole/ChatRoleSelect";
import { useItemHref, useOpenItem } from "../desktopHome/desktopParts";
import { linkClick } from "../fleetLinks";
import { NeedsAlert } from "../needs/NeedsColumn";
import { needsOfChat, useNeeds } from "../needs/needsData";
import { useOpenChat } from "../phoneNow/phoneParts";
import { useHubHome, useRepoPage } from "../phoneRepos/phoneReposData";
import { RepoSwitcher } from "../repoSwitch/RepoSwitcher";
import { switchTarget } from "../repoSwitch/repoSwitch";
import { useFleetChat } from "../sidebar/fleetSidebarData";
import { useRepoLinks } from "../useRepoLinks";
import { chatItemCounts } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";

/**
 * Fleet fork (#59): the line under a repo chat's top bar, in place of T3's chat list: the repo
 * (its page), which of its agents this chat is (or, #62, the ticket it was started for), the
 * chat's open Work Items, and what it raised to Rigo. Computer only (the phone has Items in the bar and Needs you on Now), and not in the
 * repo page's chat pop-up, which shows the chat alone.
 */
export function ChatRepoLine(props: {
  readonly environmentId: string;
  readonly threadId: string;
  /** #62: the window is too narrow for the right-hand box, so the ticket opens from a chip here. */
  readonly ticketChip?: boolean;
}) {
  const { isMobile } = useSidebar();
  const chat = useFleetChat(props.environmentId, props.threadId);
  if (isMobile || isChatPopup || !chat?.app) return null;
  return (
    <RepoLine
      app={chat.app}
      environmentId={props.environmentId}
      threadId={props.threadId}
      ticketChip={props.ticketChip === true}
    />
  );
}

function RepoLine(props: {
  readonly app: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly ticketChip: boolean;
}) {
  const openItem = useOpenItem();
  const itemLink = useItemHref();
  const oneAddress = useOneAddress();
  const now = new Date(useNowMinute());
  const { items, loaded } = useWorkItems(props.threadId);
  const counts = chatItemCounts(items);
  const raised = needsOfChat(useNeeds(), props.threadId);
  const raisedCount = raised.needs.length + (raised.reminders?.length ?? 0);
  const links = useRepoLinks();
  const openRepo = (app: string) => links.open(app);
  // #60: another repo opens its chat for this chat's agent role, else that repo's page.
  const page = useRepoPage(props.app);
  const ticket = page ? chatTicketOf(page, props.threadId, links.href) : null;
  // #62: the line drops its lower-priority parts as it narrows instead of overlapping them.
  const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
  const measure = (element: HTMLDivElement | null) => {
    if (!element) return;
    return observeResize(element, (entries) => {
      const entry = entries.at(-1);
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
  };
  const parts = repoLineParts(width, ticket !== null);
  const home = useHubHome();
  const threads = useVisibleThreadShells();
  const openChat = useOpenChat();
  const switchTo = (app: string) => {
    const target = switchTarget({
      oneAddress,
      repos: home.repos,
      app,
      role: page ? chatRoleOf(page, props.threadId).role : null,
      nowMs: Date.now(),
      reachable: (threadId) => threads.some((thread) => thread.id === threadId),
    });
    if (target.kind === "chat") openChat(target.threadId, target.environmentId);
    else openRepo(target.app);
  };
  return (
    <div
      ref={measure}
      data-chat-repo-line=""
      className="flex h-10 shrink-0 items-center gap-3 overflow-hidden border-b bg-muted/40 pr-(--workspace-gutter-end) pl-(--workspace-gutter-start) text-xs"
    >
      <RepoSwitcher
        app={props.app}
        onPick={switchTo}
        className="-ms-1 max-w-60 shrink-0 px-1 py-0.5 font-semibold text-foreground"
        top={
          <MenuItem
            render={<a href={links.href(props.app)} />}
            onClick={linkClick(() => openRepo(props.app))}
          >
            Open the {props.app} repo page
          </MenuItem>
        }
      />
      {ticket ? (
        <TicketLine ticket={ticket} chip={props.ticketChip} parts={parts} />
      ) : (
        <ChatRoleLine app={props.app} threadId={props.threadId} className="shrink" />
      )}
      {loaded && parts.workItems ? (
        <a
          href={itemLink(props.threadId, props.environmentId)}
          onClick={linkClick(() =>
            openItem({ threadId: props.threadId, environmentId: props.environmentId }),
          )}
          aria-label={
            oneAddress
              ? "Open this chat's Work Items in Review"
              : "Open this chat's Work Items in a Review tab"
          }
          className="flex shrink-0 items-center gap-1 whitespace-nowrap text-muted-foreground hover:text-foreground hover:underline"
        >
          <ListChecksIcon className="size-3.5" />
          {counts.open === 0
            ? "No open Work Items"
            : `${counts.open} open Work Item${counts.open === 1 ? "" : "s"}`}
          {counts.needsYou > 0 ? (
            <span className="ms-0.5 rounded-full bg-warning/15 px-1.5 text-2xs leading-4 font-semibold text-warning">
              {counts.needsYou} for you
            </span>
          ) : null}
        </a>
      ) : null}
      <span className="flex-1" />
      {raisedCount > 0 ? (
        <span className="shrink-0">
          <NeedsAlert now={now} threadId={props.threadId} />
        </span>
      ) : null}
    </div>
  );
}

/** #62: a ticket chat's ticket, in place of the role drop-down, which doesn't apply to it. */
function TicketLine(props: {
  readonly ticket: ChatTicket;
  readonly chip: boolean;
  readonly parts: RepoLineParts;
}) {
  const { ticket, parts } = props;
  return (
    <span
      data-chat-ticket={ticket.id}
      className="flex min-w-0 items-center gap-2 overflow-hidden text-2xs"
    >
      {props.chip ? <ChatTicketChip ticket={ticket} /> : null}
      <span className="min-w-0 truncate text-foreground">
        {props.chip ? null : <span className="text-muted-foreground">Ticket: </span>}
        {ticket.type} · {ticket.title}
      </span>
      {ticket.who && parts.who ? (
        <span className="shrink-0 whitespace-nowrap text-muted-foreground">from {ticket.who}</span>
      ) : null}
      {parts.status ? (
        <span className="shrink-0 rounded-full bg-muted px-1.5 leading-4 font-semibold whitespace-nowrap text-muted-foreground">
          {ticket.status}
        </span>
      ) : null}
      <span className="shrink-0 whitespace-nowrap">
        <OpenNeedLink look="text" link={{ href: ticket.href, label: "Open ticket" }} />
      </span>
    </span>
  );
}
