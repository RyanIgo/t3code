import { useRouter } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { itemHref, linkClick } from "../fleetLinks";
import { useItemsHome } from "../home/itemsHomeData";
import { useWorkItems } from "../workItems/workItemsStore";
import { otherItems } from "./onePage";

/**
 * Fleet fork: under a chat's Work Items list on the one page, what the repo's other chats have
 * for Rigo (to test first), each opening on its own chat's page. Read from the hub's home summary,
 * one read for every chat, so a repo with many chats costs nothing extra.
 */
export function RepoOthers(props: { readonly threadId: string }) {
  const router = useRouter();
  const { app } = useWorkItems(props.threadId);
  const items = otherItems(useItemsHome(), app, props.threadId);
  const [folded, setFolded] = useState(false);
  if (app === null || items.length === 0) return null;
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
          <span className="min-w-0 flex-1 truncate text-start">Other chats in {app}</span>
          <span className="tabular-nums">{items.length}</span>
        </button>
      </h3>
      {folded ? null : (
        <ul className="mt-1">
          {items.map((item) => {
            const href = itemHref(item.threadId, item.environmentId, item.number);
            return (
              <li key={`${item.threadId}:${item.number}`}>
                <a
                  href={href}
                  onClick={linkClick(() => router.history.push(href))}
                  className="flex items-center gap-1.5 rounded px-1 py-1 text-xs hover:bg-muted/60"
                >
                  <span className="w-7 shrink-0 font-semibold text-muted-foreground">
                    {item.number === 0 ? "?" : `#${item.number}`}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{item.title}</span>
                    <span className="block truncate text-2xs text-muted-foreground">
                      {item.chat ?? "chat"} ·{" "}
                      <span className={cn(item.toTest && "font-medium text-foreground")}>
                        {item.why}
                      </span>
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
