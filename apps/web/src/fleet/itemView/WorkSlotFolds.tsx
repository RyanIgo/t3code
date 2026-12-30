import { useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useChatArtifacts } from "../artifacts/chatArtifactsData";
import { itemHref, linkClick } from "../fleetLinks";
import { useItemsHome } from "../home/itemsHomeData";
import type { WorkItem } from "../workItems/workItems";
import { useWorkItems } from "../workItems/workItemsStore";
import type { FoldKey } from "./ItemScreen";
import { HelperLine, PagesSlot } from "./WorkSlots";
import { charterOf, milestoneName, pagesLine, pagesOf, workingHelper } from "./workSlots.logic";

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
