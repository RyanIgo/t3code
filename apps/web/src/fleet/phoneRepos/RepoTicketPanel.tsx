import { useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { createContext, type ReactNode, useContext, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { toastManager } from "~/components/ui/toast";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";

import type { FleetHubSearch } from "../FleetHubPage";
import { SheetFrame, SnoozeButtons, TicketClose, TicketDetails } from "../phoneNow/NeedSheet";
import { snooze } from "../needs/needsData";
import { closeTicket } from "../phoneNow/phoneNowData";
import { failToast } from "../phoneNow/phoneParts";
import { PanelTitle } from "../phoneNow/panelTitle";
import { ticketType } from "../rowTypes/rowTypes";
import { TypeChip } from "../rowTypes/TypeChip";
import { timeAgo } from "../workItems/workItems";
import {
  type RepoPage,
  type RepoTicket,
  refreshRepoPage,
  repoTicketView,
  ticketFromPath,
  useTicketArchive,
} from "./phoneReposData";
import { TICKET_STATE } from "../quickTicket/quickTicket";
import { useNavRules } from "../navRules";

/** "all": the panel shows the repo's ticket list instead of one ticket. */
export const ALL_TICKETS = "all";

/**
 * #17: the ticket open in the repo page's panel, from the address (`&ticket=<id>`, or an older
 * link's `#ticket-<id>`), and a setter that writes it there so links and Back work.
 */
export type RepoTicketState = readonly [string | null, (ticket: string | null) => void];

/** #95: on a `/repos/<name>` page the ticket is in the path; that page provides it here. */
export const RepoTicketAddress = createContext<RepoTicketState | null>(null);

export function useRepoTicket(): RepoTicketState {
  const address = useContext(RepoTicketAddress);
  const search: FleetHubSearch = useSearch({ strict: false });
  const navigate = useNavigate({ from: "/hub/$page" });
  if (address) return address;
  const open = search.ticket ?? ticketFromPath(search.path);
  const set = (ticket: string | null) =>
    void navigate({
      search: (previous: FleetHubSearch): FleetHubSearch => {
        const { ticket: _ticket, ...rest } = previous;
        // An older link's #ticket-<id> stays out of the address once the panel takes over.
        const path = rest.path?.replace(/#ticket-[\w-]+$/, "");
        return {
          ...rest,
          ...(path ? { path } : {}),
          ...(ticket ? { ticket } : {}),
        };
      },
    });
  return [open, set] as const;
}

/**
 * #17: a repo's tickets in a panel over its page (right on a computer, from the bottom on a phone):
 * one ticket with what it waits on, its summaries, what they said, steps, PR, chat and machine,
 * Snooze and Close; a closed one with how it ended. "all" lists open and closed tickets.
 */
export function RepoTicketPanel(props: {
  readonly page: RepoPage | null;
  readonly app: string;
  readonly ticket: string | null;
  readonly onTicket: (ticket: string | null) => void;
  readonly side: "right" | "bottom";
}) {
  const body = useRef<HTMLDivElement>(null);
  return (
    <Sheet open={props.ticket !== null} onOpenChange={(open) => !open && props.onTicket(null)}>
      <SheetPopup
        side={props.side}
        showCloseButton={props.side === "right"}
        className={props.side === "right" ? "w-[32rem] max-w-[calc(100vw-3rem)]" : "max-h-[88dvh]"}
        initialFocus={body}
        aria-label={props.ticket === ALL_TICKETS ? `${props.app} tickets` : "Ticket"}
      >
        <SheetFrame ref={body} handle={props.side === "bottom"}>
          {props.ticket === null ? null : props.ticket === ALL_TICKETS ? (
            <AllTickets page={props.page} app={props.app} onTicket={props.onTicket} />
          ) : (
            <OneTicket
              page={props.page}
              app={props.app}
              id={props.ticket}
              onTicket={props.onTicket}
            />
          )}
        </SheetFrame>
      </SheetPopup>
    </Sheet>
  );
}

function OneTicket(props: {
  readonly page: RepoPage | null;
  readonly app: string;
  readonly id: string;
  readonly onTicket: (ticket: string | null) => void;
}) {
  const ticket = props.page?.tickets.find((entry) => entry.id === props.id);
  const navRules = useNavRules();
  // R6: a ticket's ‹ goes to its repo; the list is a plain link beside it.
  const allButton = navRules ? (
    <div className="flex items-center justify-between gap-2">
      <Button variant="ghost" size="sm" onClick={() => props.onTicket(null)}>
        <ChevronLeftIcon /> {props.app}
      </Button>
      <Button variant="link" size="sm" onClick={() => props.onTicket(ALL_TICKETS)}>
        All tickets
      </Button>
    </div>
  ) : (
    <Button
      variant="ghost"
      size="sm"
      className="self-start"
      onClick={() => props.onTicket(ALL_TICKETS)}
    >
      <ChevronLeftIcon /> All tickets on {props.app}
    </Button>
  );
  if (!props.page) return <p className="text-sm text-muted-foreground">Loading the ticket…</p>;
  if (ticket) return <TicketView ticket={ticket} allButton={allButton} />;
  // Closed more than a week ago: the page doesn't carry it, the archive does.
  return <ArchivedTicket app={props.app} id={props.id} allButton={allButton} />;
}

function ArchivedTicket(props: {
  readonly app: string;
  readonly id: string;
  readonly allButton: ReactNode;
}) {
  const archive = useTicketArchive(props.app);
  const ticket = archive?.find((entry) => entry.id === props.id);
  if (ticket) return <TicketView ticket={ticket} allButton={props.allButton} />;
  return (
    <>
      {props.allButton}
      <p className="text-sm text-muted-foreground">
        {archive === null
          ? "Loading the ticket…"
          : `There's no ticket ${props.id} on ${props.app}'s page.`}
      </p>
    </>
  );
}

function TicketView(props: { readonly ticket: RepoTicket; readonly allButton: ReactNode }) {
  const { ticket } = props;
  const now = new Date(useNowMinute());
  const [busy, setBusy] = useState(false);
  const closed = ticket.state === "closed";
  const after = (change: Promise<unknown>, title: string) => {
    setBusy(true);
    void change
      .then(() => refreshRepoPage(ticket.app))
      .then(() => toastManager.add({ type: "success", title }))
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  return (
    <>
      {props.allButton}
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <TypeChip type={ticketType(ticket.type)} />
        <StatePill state={ticket.state} />
        <span className="min-w-0 truncate text-muted-foreground">
          {[ticket.app, ticket.who, `opened ${timeAgo(ticket.createdAt, now)}`]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <PanelTitle>{ticket.title}</PanelTitle>
      {closed ? (
        <div className="flex flex-col gap-1 rounded-lg border border-success/40 bg-success/8 p-3">
          <span className="text-xs font-medium text-muted-foreground">How it ended</span>
          <p className="text-sm font-semibold">{ticket.outcome ?? "Closed"}</p>
        </div>
      ) : null}
      <TicketDetails ticket={repoTicketView(ticket)} now={now} />
      <p className="text-xs text-muted-foreground">Updated {timeAgo(ticket.updatedAt, now)}</p>
      {closed ? null : (
        <>
          <SnoozeButtons
            now={now}
            busy={busy}
            onSnooze={(until) => after(snooze({ ticket }, until), "Ticket snoozed")}
          />
          <TicketClose
            busy={busy}
            onClose={(outcome) => after(closeTicket(ticket, outcome), `Ticket closed: ${outcome}`)}
          />
        </>
      )}
    </>
  );
}

function StatePill(props: { readonly state: string }) {
  return (
    <span
      className={cn(
        "rounded-full px-1.5 text-2xs leading-4 font-semibold",
        props.state === "you"
          ? "bg-destructive/12 text-destructive"
          : props.state === "working"
            ? "bg-info/12 text-info-foreground"
            : props.state === "closed"
              ? "bg-success/12 text-success-foreground"
              : "bg-muted text-muted-foreground",
      )}
    >
      {TICKET_STATE[props.state] ?? props.state}
    </span>
  );
}

/** Open tickets, then the week's closed ones; older closed tickets load on request. */
function AllTickets(props: {
  readonly page: RepoPage | null;
  readonly app: string;
  readonly onTicket: (ticket: string | null) => void;
}) {
  const [older, setOlder] = useState(false);
  if (!props.page) return <p className="text-sm text-muted-foreground">Loading tickets…</p>;
  const open = props.page.tickets.filter((ticket) => ticket.state !== "closed");
  const closed = props.page.tickets.filter((ticket) => ticket.state === "closed");
  return (
    <>
      <PanelTitle>Tickets on {props.app}</PanelTitle>
      <TicketList title="Open" tickets={open} empty="No open tickets." onTicket={props.onTicket} />
      <TicketList
        title="Closed this week"
        tickets={closed}
        empty="None closed this week."
        onTicket={props.onTicket}
      />
      {older ? (
        <OlderTickets
          app={props.app}
          shown={new Set(props.page.tickets.map((ticket) => ticket.id))}
          onTicket={props.onTicket}
        />
      ) : (
        <Button variant="outline" size="sm" className="self-start" onClick={() => setOlder(true)}>
          Show older closed tickets
        </Button>
      )}
    </>
  );
}

function OlderTickets(props: {
  readonly app: string;
  readonly shown: ReadonlySet<string>;
  readonly onTicket: (ticket: string | null) => void;
}) {
  const archive = useTicketArchive(props.app);
  if (archive === null)
    return <p className="text-sm text-muted-foreground">Loading older tickets…</p>;
  return (
    <TicketList
      title="Closed earlier"
      tickets={archive.filter((ticket) => ticket.state === "closed" && !props.shown.has(ticket.id))}
      empty="No older closed tickets."
      onTicket={props.onTicket}
    />
  );
}

function TicketList(props: {
  readonly title: string;
  readonly tickets: ReadonlyArray<RepoTicket>;
  readonly empty: string;
  readonly onTicket: (ticket: string | null) => void;
}) {
  const now = new Date(useNowMinute());
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">
        {props.title} · {props.tickets.length}
      </h3>
      {props.tickets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{props.empty}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {props.tickets.map((ticket) => (
            <li key={ticket.id}>
              <button
                type="button"
                onClick={() => props.onTicket(ticket.id)}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg border bg-card px-3 py-2 text-left hover:border-ring/60"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5">
                    <TypeChip type={ticketType(ticket.type)} />
                    <StatePill state={ticket.state} />
                  </span>
                  <span className="text-sm font-medium">{ticket.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[
                      ticket.who,
                      ticket.state === "closed" ? ticket.outcome : ticket.waitingFor,
                      timeAgo(ticket.updatedAt, now),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
