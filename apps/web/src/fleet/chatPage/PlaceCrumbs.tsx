import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "~/components/WorkspaceBreadcrumb";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useEnvironmentIdentities } from "~/state/environments";
import { cn } from "~/lib/utils";

import { chatHref, itemHref, linkClick } from "../fleetLinks";
import { useRepoPage } from "../phoneRepos/phoneReposData";
import { useFleetChat } from "../sidebar/fleetSidebarData";
import { useRepoLinks } from "../useRepoLinks";
import { chatTicketOf } from "./chatTicket";

/** One step of where a page belongs: its label and, when it has one, its page's address. */
export interface PlaceCrumb {
  readonly label: string;
  readonly href?: string | null;
  /** The longer name, on hover (a ticket's or item's title). */
  readonly title?: string;
  /** A control in the step's place (the repo page's repo switcher), which goes there itself. */
  readonly node?: ReactNode;
}

export const HOME_CRUMB: PlaceCrumb = { label: "Home", href: "/hub/overview" };

/**
 * Where a chat belongs, as the steps of its breadcrumb: Home › repo (or Chats) › ticket ›
 * chat › item. Each step but Chats (no page of its own) links to its page.
 */
export function chatCrumbs(input: {
  readonly repo: { readonly name: string; readonly href: string } | null;
  readonly ticket: { readonly id: string; readonly title: string; readonly href: string } | null;
  readonly chat: { readonly title: string; readonly href: string | null };
  readonly item: { readonly number: number; readonly title: string; readonly href: string } | null;
}): ReadonlyArray<PlaceCrumb> {
  const crumbs: PlaceCrumb[] = [HOME_CRUMB];
  crumbs.push(input.repo ? { label: input.repo.name, href: input.repo.href } : { label: "Chats" });
  if (input.ticket)
    crumbs.push({
      label: `Ticket ${input.ticket.id}`,
      href: input.ticket.href,
      title: input.ticket.title,
    });
  crumbs.push({ label: input.chat.title || "This chat", href: input.chat.href });
  if (input.item)
    crumbs.push({
      label: `#${input.item.number} ${input.item.title}`,
      href: input.item.href,
      title: input.item.title,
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
        className="min-w-0 flex-1 overflow-hidden"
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
              grow={current}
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
              className="block max-w-48 shrink-0 truncate rounded-full border px-1.5 text-2xs leading-4 font-medium whitespace-nowrap text-muted-foreground"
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
  /** The page itself takes what room is left; the steps before it shrink to their ellipsis. */
  readonly grow: boolean;
  readonly children: ReactNode;
}) {
  return (
    <>
      <WorkspaceBreadcrumbItem
        current={props.current}
        className={cn("min-w-0 shrink", props.grow ? "max-w-[50ch]" : "max-w-56")}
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
  const machine =
    useEnvironmentIdentities().find(
      (environment) => environment.environmentId === props.environmentId,
    )?.label ?? null;
  const crumbs = chatCrumbs({
    repo: props.app ? { name: props.app, href: links.href(props.app) } : null,
    ticket: props.ticket ?? null,
    chat: { title: props.title, href: chatHref(props.threadId, props.environmentId) ?? null },
    item: props.item
      ? {
          ...props.item,
          href: itemHref(props.threadId, props.environmentId, props.item.number, true, true),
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
  return (
    <ChatPlaceCrumbs
      {...props}
      className={cn("h-9 shrink-0 border-b bg-background px-3", props.className)}
    />
  );
}
