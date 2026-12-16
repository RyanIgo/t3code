import { useRouter } from "@tanstack/react-router";
import { ArrowRightIcon, ChevronLeftIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "~/components/ui/button";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { isElectron } from "~/env";

import { HOME_CRUMB, PlaceCrumbs } from "../chatPage/PlaceCrumbs";
import { chatHref, linkClick } from "../fleetLinks";
import { HubReadOnlyBanner } from "../HubReadOnlyBanner";
import { PhoneTopBar } from "../phoneNow/phoneParts";
import { type RepoTicket, useRepoPage, useTicketArchive } from "../phoneRepos/phoneReposData";
import { useIsTicketChat } from "../sidebar/fleetSidebarData";
import { Tip } from "../TipButton";
import { useRepoLinks } from "../useRepoLinks";
import { TicketChips } from "./TicketBar";
import { TicketScreen } from "./TicketScreen";
import { chatTicketRow } from "./ticketScreen.logic";
import { useTicketThread, useTicketWaiting } from "./useTicketChat";

/**
 * Fleet fork: a ticket's own address. On a computer it goes on to the ticket's chat page,
 * where the app stands beside it; on the phone, and for a ticket with no open chat here, the same
 * screen fills this page.
 */
export function TicketAddress(props: {
  readonly app: string;
  readonly id: string;
  readonly phone: boolean;
}) {
  const page = useRepoPage(props.app);
  const ticket = page?.tickets.find((entry) => entry.id === props.id);
  if (!page) return <TicketShell {...props} ticket={null} message="Loading the ticket…" />;
  if (!ticket) return <ArchivedTicket {...props} />;
  const own = ticket.agent !== null && chatTicketRow(page, ticket.agent)?.id === ticket.id;
  return <TicketOrChat {...props} ticket={ticket} own={own} />;
}

/** Closed more than a week ago: the page doesn't carry it, the archive does. */
function ArchivedTicket(props: Parameters<typeof TicketAddress>[0]) {
  const archive = useTicketArchive(props.app);
  const ticket = archive?.find((entry) => entry.id === props.id) ?? null;
  return (
    <TicketShell
      {...props}
      ticket={ticket}
      message={
        archive === null ? "Loading the ticket…" : `There's no such ticket on ${props.app}'s page.`
      }
    />
  );
}

function TicketOrChat(
  props: Parameters<typeof TicketAddress>[0] & {
    readonly ticket: RepoTicket;
    /** The ticket its chat's page would show. */
    readonly own: boolean;
  },
) {
  const router = useRouter();
  const thread = useTicketThread(props.ticket);
  const isTicketChat = useIsTicketChat(thread?.environmentId ?? "", thread?.threadId ?? "");
  const chat =
    !props.phone && props.own && isTicketChat && thread
      ? chatHref(thread.threadId, thread.environmentId)
      : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replaces the address once the chat that shows this ticket is known
  useEffect(() => {
    if (chat) router.history.replace(`${chat}?ticket`);
  }, [chat, router]);
  return (
    <TicketShell {...props} message="Opening the ticket…" ticket={chat ? null : props.ticket} />
  );
}

function TicketShell(props: {
  readonly app: string;
  readonly phone: boolean;
  readonly ticket: RepoTicket | null;
  readonly message: string;
}) {
  const { app, ticket, phone } = props;
  const links = useRepoLinks();
  const thread = useTicketThread(ticket);
  const toRepo = linkClick(() => links.open(app));
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {phone ? (
        <PhoneTopBar
          title={app}
          start={
            <Tip tip={`Back to ${app}`}>
              <Button
                size="icon-lg"
                variant="ghost"
                aria-label={`Back to ${app}`}
                render={<a href={links.href(app)} />}
                onClick={toRepo}
              >
                <ChevronLeftIcon />
              </Button>
            </Tip>
          }
        />
      ) : (
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <PlaceCrumbs
            crumbs={[
              HOME_CRUMB,
              { label: app, href: links.href(app), fit: "first" },
              { label: ticket?.title ?? "Ticket" },
            ]}
          />
        </WorkspacePageHeader>
      )}
      <HubReadOnlyBanner />
      {ticket ? (
        <>
          <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
            {ticket.agent ? (
              <ChipsOfChat ticket={ticket} threadId={ticket.agent} />
            ) : (
              <TicketChips ticket={ticket} waiting={null} />
            )}
            <span className="flex-1" />
            {phone ? null : (
              <Button
                size="xs"
                variant="outline"
                render={<a href={links.href(app)} />}
                onClick={toRepo}
              >
                <ArrowRightIcon /> Repo page
              </Button>
            )}
          </div>
          <TicketScreen ticket={ticket} threadRef={thread} phone={phone} beside={false} />
        </>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">{props.message}</p>
      )}
    </div>
  );
}

/** The chips say whose move it is by the same list the screen under them shows. */
function ChipsOfChat(props: { readonly ticket: RepoTicket; readonly threadId: string }) {
  const { asks, loaded } = useTicketWaiting(props.threadId, props.ticket);
  return <TicketChips ticket={props.ticket} waiting={loaded ? asks.length > 0 : null} />;
}
