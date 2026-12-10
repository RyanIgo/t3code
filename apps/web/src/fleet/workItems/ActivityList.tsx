import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { chatHref, linkClick } from "../fleetLinks";
import { useOpenChat } from "../phoneNow/phoneParts";
import { type ActivityRow, type ActorKind } from "./activity";

const WHO_TONE: Record<ActorKind, string> = {
  rigo: "text-foreground",
  dev: "text-info",
  helper: "text-warning",
  agent: "text-muted-foreground",
};

const stamp = (iso: string) =>
  new Date(iso).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** #67: who did what on the item (Rigo, this chat, or a helper chat), newest first; collapsed. */
export function ActivityList(props: { readonly rows: ReadonlyArray<ActivityRow> }) {
  const [open, setOpen] = useState(false);
  const openChat = useOpenChat();
  return (
    <section className="mb-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="mb-1.5 flex cursor-pointer items-center gap-1 text-2xs font-semibold tracking-wide text-muted-foreground uppercase hover:text-foreground"
      >
        <ChevronRightIcon className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        Activity ({props.rows.length})
      </button>
      {open && props.rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nothing logged yet.</p>
      ) : null}
      {open ? (
        <ul className="space-y-0.5 text-xs">
          {props.rows.map((row) => {
            const href = row.chat ? chatHref(row.chat.threadId, row.chat.environmentId) : undefined;
            return (
              <li key={row.key} className="flex gap-2">
                <span className="shrink-0 text-muted-foreground tabular-nums">{stamp(row.at)}</span>
                <span className={cn("shrink-0 font-medium", WHO_TONE[row.kind])}>
                  {row.chat && href ? (
                    <a
                      href={href}
                      onClick={linkClick(() =>
                        openChat(row.chat?.threadId ?? "", row.chat?.environmentId ?? null),
                      )}
                      className="underline-offset-2 hover:underline"
                    >
                      {row.who}
                    </a>
                  ) : (
                    row.who
                  )}
                </span>
                <span className="min-w-0 break-words">{row.what}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
