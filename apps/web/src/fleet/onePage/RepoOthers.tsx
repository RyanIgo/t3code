import { useRouter } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { itemHref, linkClick } from "../fleetLinks";
import { useItemsHome } from "../home/itemsHomeData";
import { groupRepoItems, rowKeyOf } from "../repoItems/repoItemsData";
import { WithRepoItems } from "../repoItems/WithRepoItems";
import { StatusPill } from "../workItems/ItemStatusPicker";
import { useWorkItems } from "../workItems/workItemsStore";

/**
 * Fleet fork: under a chat's Work Items list on the one page, what the repo's other chats
 * have for Rigo (to test, needs you, new), each opening on its own chat's page. The agents' work
 * is only counted, so the list stays short.
 */
export function RepoOthers(props: { readonly threadId: string }) {
  const { app } = useWorkItems(props.threadId);
  const home = useItemsHome();
  const chats = (home?.repos.find((repo) => repo.app === app)?.chats ?? []).filter(
    (chat) => chat.threadId !== props.threadId,
  );
  if (!app || chats.length === 0) return null;
  return (
    <WithRepoItems
      chats={chats}
      settleOnError
      render={(rows) => <OthersList app={app} groups={groupRepoItems(rows)} />}
    />
  );
}

function OthersList(props: {
  readonly app: string;
  readonly groups: ReturnType<typeof groupRepoItems>;
}) {
  const router = useRouter();
  const [folded, setFolded] = useState(false);
  const yours = props.groups.filter((group) => !group.muted).flatMap((group) => group.rows);
  const agents = props.groups
    .filter((group) => group.muted)
    .reduce((sum, group) => sum + group.rows.length, 0);
  if (yours.length === 0 && agents === 0) return null;
  return (
    <section className="mt-4 border-t pt-2" data-one-page-others="">
      <h3>
        <button
          type="button"
          aria-expanded={!folded}
          onClick={() => setFolded(!folded)}
          className="flex w-full cursor-pointer items-center gap-1 px-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 transition-transform", !folded && "rotate-90")}
          />
          <span className="min-w-0 flex-1 truncate text-start">Other chats in {props.app}</span>
          <span className="tabular-nums">{yours.length}</span>
        </button>
      </h3>
      {folded ? null : (
        <ul className="mt-1">
          {yours.map((row) => {
            const href = itemHref(row.threadId, row.environmentId, row.item.number);
            return (
              <li key={rowKeyOf(row)}>
                <a
                  href={href}
                  onClick={linkClick(() => router.history.push(href))}
                  className="flex items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-muted/60"
                >
                  <span className="w-7 shrink-0 font-semibold text-muted-foreground">
                    #{row.item.number}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{row.item.title}</span>
                    <span className="block truncate text-2xs text-muted-foreground">
                      {row.chat ?? "chat"}
                    </span>
                  </span>
                  <StatusPill
                    move={row.item.summary.move}
                    wontDo={row.item.summary.wontDo}
                    toTest={row.item.summary.toTest}
                    size="compact"
                    changeable={false}
                  />
                </a>
              </li>
            );
          })}
          {agents > 0 ? (
            <li className="px-1 py-1 text-2xs text-muted-foreground">
              {agents} more with the agents
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}
