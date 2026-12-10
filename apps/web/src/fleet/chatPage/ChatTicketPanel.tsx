import { ChevronDownIcon, ChevronRightIcon, TicketIcon } from "lucide-react";
import { useState } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { useSidebar } from "~/components/ui/sidebar";
import { useNowMinute } from "~/hooks/useNowMinute";

import { isChatPopup } from "../chatPopup/chatPopupMode";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { useRepoPage } from "../phoneRepos/phoneReposData";
import { useFleetChat, useIsTicketChat } from "../sidebar/fleetSidebarData";
import { useRepoLinks } from "../useRepoLinks";
import { timeAgo } from "../workItems/workItems";
import { type ChatTicket, chatTicketOf } from "./chatTicket";

const COLLAPSED_KEY = "fleet-chat-ticket-collapsed";

const readCollapsed = () => {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
};

/** #62: whether this chat shows a ticket: a ticket's chat, on a computer, outside the chat pop-up. */
export function useTicketChatShown(environmentId: string, threadId: string): boolean {
  const { isMobile } = useSidebar();
  const isTicketChat = useIsTicketChat(environmentId, threadId);
  return isTicketChat && !isMobile && !isChatPopup;
}

/**
 * Fleet fork (#62): a ticket chat's ticket at the top of the right-hand box, above the machine,
 * branch and changes, or in the box's place when it is closed. Computer only, and not in the repo
 * page's chat pop-up; other chats show nothing.
 */
export function ChatTicketPanel(props: {
  readonly environmentId: string;
  readonly threadId: string;
}) {
  const { isMobile } = useSidebar();
  const chat = useFleetChat(props.environmentId, props.threadId);
  if (isMobile || isChatPopup || !chat?.app) return null;
  return <TicketOfChat app={chat.app} threadId={props.threadId} />;
}

function TicketOfChat(props: { readonly app: string; readonly threadId: string }) {
  const page = useRepoPage(props.app);
  const links = useRepoLinks();
  const ticket = page ? chatTicketOf(page, props.threadId, links.href) : null;
  return ticket ? <TicketPanel ticket={ticket} /> : null;
}

/**
 * #62: on a window too narrow for the right-hand box, the ticket line's chip opens the ticket
 * without going through T3's details button.
 */
export function ChatTicketChip(props: { readonly ticket: ChatTicket }) {
  return (
    <Popover>
      <PopoverTrigger
        aria-label="Show the ticket"
        render={
          <button
            type="button"
            className="flex shrink-0 items-center gap-1 rounded-full border border-border px-1.5 leading-4 font-medium text-foreground hover:bg-accent"
          >
            <TicketIcon className="size-3" />
            Ticket
          </button>
        }
      />
      <PopoverPopup align="start" width="lg" padding="none">
        <div className="max-h-[min(32rem,calc(var(--available-height,100dvh)-1rem))] overflow-y-auto">
          <TicketPanel ticket={props.ticket} foldable={false} />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function TicketPanel(props: { readonly ticket: ChatTicket; readonly foldable?: boolean }) {
  const { ticket } = props;
  const foldable = props.foldable !== false;
  const now = new Date(useNowMinute());
  const [storedCollapsed, setCollapsed] = useState(readCollapsed);
  const collapsed = foldable && storedCollapsed;
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // A browser without storage still collapses, just not across reloads.
    }
  };
  const Chevron = collapsed ? ChevronRightIcon : ChevronDownIcon;
  const summaries = [
    { label: "Issue", text: ticket.issue },
    { label: "Resolution", text: ticket.resolution },
    { label: "For Procore", text: ticket.procore },
  ].filter((part) => part.text);
  return (
    <section
      data-fleet-ticket-panel={ticket.id}
      aria-label="Ticket"
      className="border-b border-border/65 px-3 pt-2 pb-2.5 text-xs"
    >
      <div className="flex min-h-8 items-center gap-1">
        {foldable ? (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            className="-ms-1 flex min-w-0 flex-1 items-center gap-1 rounded px-1 py-0.5 text-start text-2xs font-medium text-muted-foreground hover:text-foreground"
          >
            <Chevron className="size-3.5 shrink-0" />
            <span className="truncate">
              Ticket · {ticket.type}
              {collapsed ? ` · ${ticket.title}` : ""}
            </span>
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate px-1 text-2xs font-medium text-muted-foreground">
            Ticket · {ticket.type}
          </span>
        )}
        <OpenNeedLink look="text" link={{ href: ticket.href, label: "Open ticket" }} />
      </div>
      {collapsed ? null : (
        <div className="mt-1 flex flex-col gap-2.5 px-1">
          <div className="flex flex-col gap-1">
            <p className="text-sm leading-snug font-semibold text-foreground">{ticket.title}</p>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
              <span>
                {ticket.who ? `From ${ticket.who}, ` : "Asked "}
                {timeAgo(ticket.askedAt, now)}
              </span>
              <span className="rounded-full bg-muted px-1.5 text-2xs leading-4 font-semibold">
                {ticket.status}
              </span>
            </p>
          </div>
          {summaries.map((part) => (
            <div key={part.label} className="flex flex-col gap-0.5">
              <h4 className="text-2xs font-medium text-muted-foreground">{part.label}</h4>
              <p className="leading-snug whitespace-pre-wrap text-foreground">{part.text}</p>
            </div>
          ))}
          {ticket.notes.length > 0 ? (
            <div className="flex flex-col gap-1">
              <h4 className="text-2xs font-medium text-muted-foreground">Latest</h4>
              <ul className="flex flex-col gap-1.5">
                {ticket.notes.map((note) => (
                  <li key={`${note.at}:${note.text}`} className="leading-snug">
                    <span className="text-2xs text-muted-foreground">
                      {note.from} · {timeAgo(note.at, now)}
                    </span>
                    <p className="line-clamp-3 text-foreground">{note.text}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
