import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "~/components/WorkspaceBreadcrumb";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useSidebarMobile } from "~/components/ui/sidebar";
import { useEnvironmentIdentities } from "~/state/environments";
import { cn } from "~/lib/utils";

import { chatHref, itemHref, linkClick } from "../fleetLinks";
import { useRepoPage } from "../phoneRepos/phoneReposData";
import { useReleaseFlag } from "../releaseFlags";
import { useFleetChat } from "../sidebar/fleetSidebarData";
import { TICKET_SCREEN_FLAG } from "../ticketView/ticketScreen.logic";
import { useRepoLinks } from "../useRepoLinks";
import { YourTurnCount } from "../yourTurn/YourTurnDrawer";
import { chatTicketOf } from "./chatTicket";

/** One step of where a page belongs: its label and, when it has one, its page's address. */
export interface PlaceCrumb {
  readonly label: string;
  readonly href?: string | null;
  /** The longer name, on hover (a ticket's or item's title). */
  readonly title?: string;
  /** A control in the step's place (the repo page's repo switcher), which goes there itself. */
  readonly node?: ReactNode;
  /**
   * How the step gives up room when the line is short: "keep" never shrinks (Home, Chats, a
   * ticket's short id); "first" is cut before the others (the repo); "last" keeps its room
   * longest (the chat and the item). Long names are cut longest first within each.
   */
  readonly fit?: "keep" | "first" | "last";
}

export const HOME_CRUMB: PlaceCrumb = { label: "Home", href: "/hub/overview", fit: "keep" };

/**
 * Where a chat belongs, as the steps of its breadcrumb: Home › repo (or Chats) › ticket ›
 * chat › item. Each step but Chats (no page of its own) links to its page.
 */
export function chatCrumbs(input: {
  readonly repo: { readonly name: string; readonly href: string } | null;
  readonly ticket: { readonly id: string; readonly title: string; readonly href: string } | null;
  readonly chat: { readonly title: string; readonly href: string | null };
  readonly item: { readonly number: number; readonly title: string; readonly href: string } | null;
  /** The ticket screen: the ticket goes by its name and stands for its chat. */
  readonly ticketNamed?: boolean;
}): ReadonlyArray<PlaceCrumb> {
  const crumbs: PlaceCrumb[] = [HOME_CRUMB];
  crumbs.push(
    input.repo
      ? { label: input.repo.name, href: input.repo.href, fit: "first" }
      : { label: "Chats", fit: "keep" },
  );
  if (input.ticket && input.ticketNamed)
    crumbs.push({ label: input.ticket.title, href: input.ticket.href, fit: "last" });
  else if (input.ticket)
    crumbs.push({
      label: `Ticket ${input.ticket.id}`,
      href: input.ticket.href,
      title: input.ticket.title,
      fit: "keep",
    });
  if (!input.ticket || !input.ticketNamed)
    crumbs.push({ label: input.chat.title || "This chat", href: input.chat.href, fit: "last" });
  if (input.item)
    crumbs.push({
      label: `#${input.item.number} ${input.item.title}`,
      href: input.item.href,
      title: input.item.title,
      fit: "last",
    });
  return crumbs;
}

/**
 * The one breadcrumb shape the chat page, the repo page and its ticket share: Home › … ›
 * the page itself, every step a link (a plain click opens it in place), with an optional small tag
 * (the chat's machine) after it.
 */
export function PlaceCrumbs(props: {
  readonly crumbs: ReadonlyArray<PlaceCrumb>;
  readonly tag?: string | null;
  readonly className?: string | undefined;
  /** Larger text, for a page's own title bar. */
  readonly large?: boolean;
}) {
  const router = useRouter();
  const last = props.crumbs.length - 1;
  return (
    <div
      data-place-crumbs=""
      className={cn(
        "flex min-w-0 items-center gap-3 overflow-hidden [-webkit-app-region:no-drag]",
        props.className,
      )}
    >
      <WorkspaceBreadcrumb
        ariaLabel="Where this page belongs"
        className="min-w-0 flex-auto overflow-hidden"
      >
        {props.crumbs.map((crumb, index) => {
          const current = index === last;
          const href = crumb.href ?? null;
          // Long names end in an ellipsis; the whole name shows on hover.
          const full = crumb.title ? `${crumb.label}: ${crumb.title}` : crumb.label;
          const text = (
            <WorkspaceBreadcrumbText className={props.large ? "text-base" : "text-sm"}>
              {crumb.label}
            </WorkspaceBreadcrumbText>
          );
          const linkClass =
            "block min-w-0 max-w-full rounded-sm hover:text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
          return (
            <PlaceCrumbStep
              key={`${crumb.href ?? ""}:${crumb.label}`}
              current={current}
              last={current}
              fit={crumb.fit ?? "last"}
            >
              {crumb.node ? (
                crumb.node
              ) : (
                <SharedTooltipTrigger
                  side="bottom"
                  label={full}
                  render={
                    href === null ? (
                      <span className="block min-w-0 max-w-full" />
                    ) : (
                      <a
                        href={router.history.createHref(href)}
                        aria-label={full}
                        aria-current={current ? "page" : undefined}
                        onClick={linkClick(() => router.history.push(href))}
                        className={linkClass}
                      />
                    )
                  }
                >
                  {text}
                </SharedTooltipTrigger>
              )}
            </PlaceCrumbStep>
          );
        })}
      </WorkspaceBreadcrumb>
      {props.tag ? (
        <SharedTooltipTrigger
          side="bottom"
          label={`This chat's machine: ${props.tag}`}
          render={
            <span
              data-place-tag=""
              className="block ms-auto max-w-48 min-w-12 shrink-[4] truncate rounded-full border px-1.5 text-2xs leading-4 font-medium whitespace-nowrap text-muted-foreground"
            />
          }
        >
          {props.tag}
        </SharedTooltipTrigger>
      ) : null}
    </div>
  );
}

function PlaceCrumbStep(props: {
  readonly current: boolean;
  readonly last: boolean;
  readonly fit: "keep" | "first" | "last";
  readonly children: ReactNode;
}) {
  return (
    <>
      <WorkspaceBreadcrumbItem
        current={props.current}
        className={cn(
          props.fit === "keep" && "shrink-0",
          // Flex shrinks in proportion to width, so the longest name is cut first.
          props.fit === "first" && "min-w-12 shrink-[8]",
          props.fit === "last" && "min-w-16 shrink",
        )}
      >
        {props.children}
      </WorkspaceBreadcrumbItem>
      {props.last ? null : (
        <WorkspaceBreadcrumbSeparator>
          <WorkspaceBreadcrumbText>›</WorkspaceBreadcrumbText>
        </WorkspaceBreadcrumbSeparator>
      )}
    </>
  );
}

/**
 * A chat's breadcrumb, from the hub's sidebar (its repo), the repo page (its ticket) and
 * this machine's environments (the machine tag). `item` is the Work Item open in the panel.
 */
export function ChatPlaceCrumbs(props: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly item?: { readonly number: number; readonly title: string } | null;
  readonly className?: string | undefined;
}) {
  const chat = useFleetChat(props.environmentId, props.threadId);
  const app = chat?.app ?? null;
  // Only a repo chat reads its repo's page (for its ticket).
  return app ? <RepoChatCrumbs {...props} app={app} /> : <ChatCrumbsOf {...props} app={null} />;
}

function RepoChatCrumbs(props: Parameters<typeof ChatPlaceCrumbs>[0] & { readonly app: string }) {
  const links = useRepoLinks();
  const page = useRepoPage(props.app);
  const ticket = page ? chatTicketOf(page, props.threadId, links.href) : null;
  return (
    <ChatCrumbsOf
      {...props}
      ticket={ticket ? { id: ticket.id, title: ticket.title, href: ticket.href } : null}
    />
  );
}

function ChatCrumbsOf(
  props: Parameters<typeof ChatPlaceCrumbs>[0] & {
    readonly app: string | null;
    readonly ticket?: { readonly id: string; readonly title: string; readonly href: string } | null;
  },
) {
  const links = useRepoLinks();
  const ticketNamed = useReleaseFlag(TICKET_SCREEN_FLAG);
  const machine =
    useEnvironmentIdentities().find(
      (environment) => environment.environmentId === props.environmentId,
    )?.label ?? null;
  const crumbs = chatCrumbs({
    repo: props.app ? { name: props.app, href: links.href(props.app) } : null,
    ticket: props.ticket ?? null,
    ticketNamed,
    chat: { title: props.title, href: chatHref(props.threadId, props.environmentId) ?? null },
    item: props.item
      ? {
          ...props.item,
          href: itemHref(props.threadId, props.environmentId, props.item.number, true),
        }
      : null,
  });
  return <PlaceCrumbs crumbs={crumbs} tag={machine} className={props.className} />;
}

/**
 * The breadcrumb as the one chat page's own full-width line, on top of the view (Chat or Work
 * Items), so nothing else in a bar squeezes it.
 */
export function ChatPlaceLine(props: Parameters<typeof ChatPlaceCrumbs>[0]) {
  // A chat on the phone has no tab bar, so Your turn's count sits on its place line.
  const phone = useSidebarMobile().isMobile;
  const crumbs = (
    <ChatPlaceCrumbs
      {...props}
      className={cn(
        "h-9 shrink-0 border-b bg-background px-3",
        phone && "min-w-0 flex-1 border-b-0",
        props.className,
      )}
    />
  );
  if (!phone) return crumbs;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-background pe-2">
      {crumbs}
      <YourTurnCount />
    </div>
  );
}
