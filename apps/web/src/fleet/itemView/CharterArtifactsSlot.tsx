import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { CHAT_DOC_FLAG } from "../artifacts/chatDoc.logic";
import { useChatArtifacts } from "../artifacts/chatArtifactsData";
import { useReleaseFlag } from "../releaseFlags";
import type { WorkItem } from "../workItems/workItems";
import { ArtifactRow } from "./ArtifactOpen";
import { sideArtifacts } from "./workSlots.logic";

/**
 * Fleet fork: the Work Items side bar's Charter & artifacts slot: the chat's charter with its doc
 * and sketches, and the open item's pages, each opened in the Work Item panel or the browser panel.
 */
export function CharterArtifactsSlot(props: {
  readonly threadId: string;
  readonly items: ReadonlyArray<WorkItem>;
  readonly active: WorkItem | null;
}) {
  const itemOnly = useReleaseFlag(CHAT_DOC_FLAG);
  const groups = sideArtifacts(
    useChatArtifacts(props.threadId),
    props.items,
    props.active,
    itemOnly,
  );
  // Open by default whenever there is something in it; a fold lasts this visit only.
  const [open, setOpen] = useState(true);
  if (groups.length === 0) return null;
  const count = groups.reduce((sum, group) => sum + group.pages.length, 0);
  const toggle = () => setOpen(!open);
  return (
    <section aria-label="Charter & artifacts" className="mb-2 rounded-lg border bg-background">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="flex min-h-9 w-full cursor-pointer items-center gap-1.5 px-2.5 text-start text-xs hover:bg-muted/50"
        >
          <ChevronRightIcon
            aria-hidden
            className={cn("size-3.5 shrink-0 text-muted-foreground", open && "rotate-90")}
          />
          <span className="flex-1 font-semibold">Charter &amp; artifacts</span>
          <span className="text-2xs text-muted-foreground">{count}</span>
        </button>
      </h3>
      {open ? (
        <div className="flex flex-col gap-2 px-2.5 pb-2">
          {groups.map((group) => (
            <div key={group.key} className="flex min-w-0 flex-col">
              <p className="truncate text-2xs font-semibold text-muted-foreground">
                {group.heading}
              </p>
              <ul className="flex flex-col">
                {group.pages.map((page) => (
                  <ArtifactRow key={page.key} page={page}>
                    {page.note ? (
                      <span
                        className={cn(
                          "shrink-0 text-2xs",
                          page.tone === "warn"
                            ? "font-semibold text-warning-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        {page.note}
                      </span>
                    ) : null}
                  </ArtifactRow>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
