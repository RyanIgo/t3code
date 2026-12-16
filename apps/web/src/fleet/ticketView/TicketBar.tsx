import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { ArrowRightIcon, MenuIcon, MessageSquareIcon, TicketIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { cn } from "~/lib/utils";

import { ChatPopup } from "../chatPopup/ChatPopup";
import { itemHref, linkClick } from "../fleetLinks";
import type { RepoTicket } from "../phoneRepos/phoneReposData";
import { TICKET_STATE, TICKET_TYPES } from "../quickTicket/quickTicket";
import { useRepoLinks } from "../useRepoLinks";
import { ChatMoreMenu } from "../workItems/DeleteControls";
import { pillLabel } from "../workItems/workItems";
import { useTicketWaiting } from "./useTicketChat";
import { itemName } from "./waiting.logic";

/** A ticket's type and whose move it is, the same chips on its chat page and its own page. */
export function TicketChips(props: {
  readonly ticket: Pick<RepoTicket, "type" | "state">;
  /** Whether its chat waits on Rigo; null while that isn't known, and the ticket's word stands. */
  readonly waiting: boolean | null;
}) {
  const { ticket } = props;
  const type = TICKET_TYPES.find((entry) => entry.id === ticket.type)?.label ?? ticket.type;
  const you = props.waiting ?? ticket.state === "you";
  // Answered, and the ticket hasn't caught up: the move is its agent's.
  const state = ticket.state === "you" ? "working" : ticket.state;
  return (
    <>
      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
        Ticket · {type}
      </span>
      <span
        className={cn(
          "flex min-w-0 shrink items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
          you ? "bg-warning/15 text-warning-foreground" : "bg-muted text-muted-foreground",
        )}
      >
        <span
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            you ? "bg-warning" : state === "working" ? "bg-info" : "bg-muted-foreground/60",
          )}
        />
        <span className="truncate">{you ? "Waiting on you" : (TICKET_STATE[state] ?? state)}</span>
      </span>
    </>
  );
}

/**
 * Fleet fork: the bar of a ticket's chat page: its Work Items folded into one button, what
 * the ticket is and whose move, then the ticket or its chat, the repo page and the chat's menu.
 */
export function TicketBar(props: {
  readonly threadRef: ScopedThreadRef;
  readonly title: string;
  readonly ticket: RepoTicket;
  readonly view: "ticket" | "chat";
  readonly onView: (view: "ticket" | "chat") => void;
}) {
  const { threadRef, ticket } = props;
  const router = useRouter();
  const links = useRepoLinks();
  const [quickLook, setQuickLook] = useState(false);
  const { items, asks, loaded } = useTicketWaiting(threadRef.threadId, ticket);
  const open = items.filter((item) => !item.stashed && item.status !== "done");
  const go = (item?: number) =>
    router.history.push(itemHref(threadRef.threadId, threadRef.environmentId, item, true));
  const other = props.view === "ticket" ? "chat" : "ticket";
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b bg-background px-3">
      <Menu>
        <MenuTrigger render={<Button size="xs" variant="outline" className="shrink-0" />}>
          <MenuIcon /> Work Items · {open.length}
        </MenuTrigger>
        <MenuPopup align="start" className="max-w-96">
          {open.map((item) => (
            <MenuItem key={item.id} onClick={() => go(item.number)}>
              <MenuItemLabel>
                {itemName(item)} {item.title}
              </MenuItemLabel>
              <span className="shrink-0 text-xs text-muted-foreground">
                {pillLabel(item.summary.move, item.summary.wontDo, item.summary.toTest)}
              </span>
            </MenuItem>
          ))}
          {open.length > 0 ? <MenuSeparator /> : null}
          <MenuItem onClick={() => go()}>All Work Items</MenuItem>
        </MenuPopup>
      </Menu>
      <TicketChips ticket={ticket} waiting={loaded ? asks.length > 0 : null} />
      <span className="min-w-0 flex-1" />
      <Button size="xs" variant="outline" className="shrink-0" onClick={() => props.onView(other)}>
        {other === "chat" ? <MessageSquareIcon /> : <TicketIcon />}
        {other === "chat" ? "Chat" : "Ticket"}
      </Button>
      <Button
        size="xs"
        variant="outline"
        className="shrink-0"
        render={<a href={links.href(ticket.app)} />}
        onClick={linkClick(() => links.open(ticket.app))}
      >
        <ArrowRightIcon /> Repo page
      </Button>
      <ChatMoreMenu
        threadRef={threadRef}
        title={props.title || "This chat"}
        offline={false}
        onQuickLook={() => setQuickLook(true)}
        quickLookInMenu
      />
      <ChatPopup
        chat={
          quickLook
            ? {
                threadId: threadRef.threadId,
                environmentId: threadRef.environmentId,
                title: props.title || "This chat",
              }
            : null
        }
        onClose={() => setQuickLook(false)}
      />
    </div>
  );
}
