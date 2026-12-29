import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useVisibleThreadShells } from "~/state/entities";

import { useChatArtifacts } from "../artifacts/chatArtifactsData";
import { itemHref, linkClick } from "../fleetLinks";
import { useItemsHome } from "../home/itemsHomeData";
import { PHONE_ITEMS_TAB_FLAG } from "../phoneTabs/phoneTabs";
import { useReleaseFlag } from "../releaseFlags";
import type { WorkItem } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";
import type { FoldKey } from "./ItemScreen";
import { CharterSlot, CrewSlot, HelperLine, PagesSlot } from "./WorkSlots";
import {
  charterLine,
  charterOf,
  crewOf,
  crewSummary,
  milestoneName,
  milestoneRows,
  pagesLine,
  pagesOf,
  workingHelper,
} from "./workSlots.logic";

/** Where the item sits in the header, charter then milestone, the charter a link. */
export function CharterPlace(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly environmentId: string | null;
}) {
  const router = useRouter();
  const found = charterOf(props.item, useChatArtifacts(props.threadId));
  if (!found) return null;
  const href = itemHref(props.threadId, props.environmentId, found.charter.number);
  const name = milestoneName(found);
  return (
    <>
      {" · "}
      <a
        href={router.history.createHref(href)}
        onClick={linkClick(() => router.history.push(href))}
        className="text-info underline-offset-2 hover:underline"
      >
        Charter #{found.charter.number} {found.charter.title}
      </a>
      {name ? ` › ${name}` : null}
    </>
  );
}

/** Milestone & charter, Artifacts, Agent & helpers: each a fold the item screen draws. */
export function ContextSlots(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly environmentId: string | null;
  readonly onOpenScreen?: ((url: string) => void) | undefined;
  readonly renderFold: (key: FoldKey, title: string, line: string, body: ReactNode) => ReactNode;
}) {
  const { item, threadId, environmentId } = props;
  const artifacts = useChatArtifacts(threadId);
  const home = useItemsHome();
  const chat = useVisibleThreadShells().find((thread) => thread.id === threadId)?.title ?? null;
  const { items } = useWorkItems(threadId);
  const found = charterOf(item, artifacts);
  const inOrder = useReleaseFlag(PHONE_ITEMS_TAB_FLAG);
  const rows = found ? milestoneRows(found, items, inOrder) : [];
  const charterItem = found
    ? (items.find((entry) => entry.number === found.charter.number) ?? null)
    : null;
  const pages = pagesOf(item, artifacts, found, charterItem);
  const homeChat = home?.repos.flatMap((repo) => repo.chats).find((c) => c.threadId === threadId);
  const crew = crewOf(item, homeChat?.crew ?? []);
  return (
    <>
      {props.renderFold(
        "charter",
        "Milestone & charter",
        charterLine(found, item, rows),
        found ? (
          <CharterSlot
            found={found}
            rows={rows}
            item={item}
            threadId={threadId}
            environmentId={environmentId}
          />
        ) : (
          <p className="text-xs text-muted-foreground">This item isn't a milestone of a charter.</p>
        ),
      )}
      {props.renderFold(
        "pages",
        "Artifacts",
        pagesLine(pages),
        <PagesSlot pages={pages} onOpenScreen={props.onOpenScreen} />,
      )}
      {props.renderFold(
        "crew",
        "Agent & helpers",
        crewSummary(chat, item, crew),
        <CrewSlot
          item={item}
          chat={chat}
          threadId={threadId}
          environmentId={environmentId}
          crew={crew}
        />,
      )}
    </>
  );
}

/** the item's documents, the plan's among them; nothing at all while it has none. */
export function ItemArtifacts(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly onOpenScreen?: ((url: string) => void) | undefined;
  readonly renderFold: (key: FoldKey, title: string, line: string, body: ReactNode) => ReactNode;
}) {
  const { item, threadId } = props;
  const artifacts = useChatArtifacts(threadId);
  const { items } = useWorkItems(threadId);
  const found = charterOf(item, artifacts);
  const charterItem = found
    ? (items.find((entry) => entry.number === found.charter.number) ?? null)
    : null;
  const pages = pagesOf(item, artifacts, found, charterItem);
  if (pages.length === 0) return null;
  return props.renderFold(
    "pages",
    "Artifacts",
    pagesLine(pages),
    <PagesSlot pages={pages} onOpenScreen={props.onOpenScreen} />,
  );
}

/** one header line, only while a helper works on this item. */
export function ItemHelper(props: {
  readonly item: WorkItem;
  readonly threadId: string;
  readonly environmentId: string | null;
}) {
  const home = useItemsHome();
  const chat = home?.repos
    .flatMap((repo) => repo.chats)
    .find((entry) => entry.threadId === props.threadId);
  const member = workingHelper(props.item, chat?.crew ?? []);
  return member ? <HelperLine member={member} environmentId={props.environmentId} /> : null;
}
