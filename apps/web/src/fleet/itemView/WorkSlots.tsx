import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

import { STATUS_LABELS } from "../artifacts/chatArtifacts.logic";
import type { CrewMember } from "../home/itemsHomeData";
import { itemHref, linkClick } from "../fleetLinks";
import { crewKind, crewText } from "../sidebar/repoAgentCards.logic";
import type { WorkItem } from "../workItems/workItems";
import { ArtifactRow } from "./ArtifactOpen";
import { type ItemCharter, type MilestoneRow, type SlotPage, stateWord } from "./workSlots.logic";

const Pill = (props: {
  readonly tone?: "ok" | "warn" | undefined;
  readonly children: ReactNode;
}) => (
  <span
    className={cn(
      "shrink-0 rounded-full px-1.5 text-2xs leading-5 whitespace-nowrap",
      props.tone === "ok" && "bg-success/10 text-success-foreground",
      props.tone === "warn" && "bg-warning/15 font-semibold text-warning-foreground",
      !props.tone && "bg-muted text-muted-foreground",
    )}
  >
    {props.children}
  </span>
);

function AppLink(props: { readonly href: string; readonly children: ReactNode }) {
  const router = useRouter();
  return (
    <a
      href={router.history.createHref(props.href)}
      onClick={linkClick(() => router.history.push(props.href))}
      className="text-info underline-offset-2 hover:underline"
    >
      {props.children}
    </a>
  );
}

/** The charter and its milestones, this one in bold; each other milestone opens its item. */
export function CharterSlot(props: {
  readonly found: ItemCharter;
  readonly rows: ReadonlyArray<MilestoneRow>;
  readonly item: WorkItem;
  readonly threadId: string;
  readonly environmentId: string | null;
}) {
  const { charter } = props.found;
  const link = (number: number) => itemHref(props.threadId, props.environmentId, number);
  return (
    <div className="flex flex-col gap-1">
      <p className="flex flex-wrap items-baseline gap-x-1.5">
        <AppLink href={link(charter.number)}>Charter #{charter.number}</AppLink>
        <span className="min-w-0">{charter.title}</span>
        <Pill>{STATUS_LABELS[charter.status]}</Pill>
      </p>
      <ul className="flex flex-col">
        {props.rows.map((milestone) => {
          const own = milestone.number === props.item.number;
          return (
            <li
              key={`${milestone.label ?? ""}:${milestone.number ?? ""}:${milestone.title}`}
              className={cn("flex items-baseline gap-2 py-0.5 text-xs", own && "font-semibold")}
            >
              <span className="w-7 shrink-0 text-muted-foreground">{milestone.label ?? ""}</span>
              <span className="min-w-0 flex-1 truncate">
                {own || milestone.number === null ? (
                  `${milestone.title}${own ? " (this one)" : ""}`
                ) : (
                  <AppLink href={link(milestone.number)}>{milestone.title}</AppLink>
                )}
              </span>
              <Pill tone={milestone.state === "done" ? "ok" : undefined}>
                {[stateWord(milestone.state), milestone.estimate].filter(Boolean).join(" · ")}
              </Pill>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The pages the item works from, each opened beside the item where the screen can. */
export function PagesSlot(props: {
  readonly pages: ReadonlyArray<SlotPage>;
  readonly onOpenScreen?: ((url: string) => void) | undefined;
}) {
  if (props.pages.length === 0)
    return <p className="text-xs text-muted-foreground">No pages for this item yet.</p>;
  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-col">
        {props.pages.map((page) => (
          <ArtifactRow key={page.key} page={page} onOpen={props.onOpenScreen}>
            {page.note ? <Pill tone={page.tone ?? undefined}>{page.note}</Pill> : null}
          </ArtifactRow>
        ))}
      </ul>
      <p className="text-2xs text-muted-foreground">Pages only; test cards stay under Testing.</p>
    </div>
  );
}

const DOT: Record<string, string> = {
  working: "bg-success",
  waiting: "bg-warning",
};

/** The chat the item belongs to, then its helpers, this item's first. */
export function CrewSlot(props: {
  readonly item: WorkItem;
  readonly chat: string | null;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly crew: ReadonlyArray<CrewMember>;
}) {
  return (
    <ul className="flex flex-col">
      <li className="flex items-baseline gap-2 py-0.5 text-xs">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-muted-foreground/50" />
        <span className="min-w-0 flex-1 truncate">
          <AppLink href={itemHref(props.threadId, props.environmentId)}>
            {props.chat ?? "The chat"}
          </AppLink>{" "}
          <span className="text-muted-foreground">the chat this item belongs to</span>
        </span>
      </li>
      {props.crew.map((member) => (
        <li key={member.thread} className="flex items-baseline gap-2 py-0.5 text-xs">
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              DOT[member.state] ?? "bg-muted-foreground/50",
            )}
          />
          <span className="min-w-0 flex-1 truncate">
            <AppLink href={itemHref(member.thread, props.environmentId)}>
              {crewKind(member.kind)}
              {member.item === props.item.number ? " on this item" : ""}
            </AppLink>{" "}
            <span className="text-muted-foreground">{crewText(member)}</span>
          </span>
          <span className="shrink-0 text-muted-foreground">{member.state}</span>
        </li>
      ))}
      {props.crew.length === 0 ? (
        <li className="py-0.5 text-xs text-muted-foreground">No helpers working for this chat.</li>
      ) : null}
    </ul>
  );
}

/** the header's one line while a helper works on this item, linked to its chat. */
export function HelperLine(props: {
  readonly member: CrewMember;
  readonly environmentId: string | null;
}) {
  const { member } = props;
  return (
    <p className="flex min-w-0 items-baseline gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", DOT.working)} />
      <span className="min-w-0 truncate">
        <AppLink href={itemHref(member.thread, props.environmentId)}>
          {crewKind(member.kind)}
        </AppLink>{" "}
        working on this item{member.on ? `: ${member.on}` : ""}
      </span>
    </p>
  );
}
