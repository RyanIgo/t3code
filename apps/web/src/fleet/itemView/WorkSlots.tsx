import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

import type { CrewMember } from "../home/itemsHomeData";
import { itemHref, linkClick } from "../fleetLinks";
import { crewKind } from "../sidebar/repoAgentCards.logic";
import { ArtifactRow } from "./ArtifactOpen";
import type { SlotPage } from "./workSlots.logic";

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
