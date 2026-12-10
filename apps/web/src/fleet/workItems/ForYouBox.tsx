import { useState } from "react";

import { cn } from "~/lib/utils";

import { type ItemComment, nextFallback, type WorkItem, unopenedPosts } from "./workItems";
import { Linked } from "./LinkedText";

const KIND_LABEL: Partial<Record<ItemComment["kind"], string>> = {
  test: "New check",
  question: "New question",
  interpretation: "Reply",
  note: "Reply",
};

const firstLine = (text: string) => text.split("\n")[0] ?? "";

/**
 * #9: the short box at the top of an item card, under its status: the agent's answer to Rigo's
 * latest note, what he hasn't opened yet, and what he does next. The full history sits below it.
 * Mount it with `key={item.id}`: what was unopened is kept from when the card opened, so opening
 * (which marks the replies read) doesn't empty the list while he reads it.
 */
export function ForYouBox(props: { readonly item: WorkItem; readonly touch?: boolean }) {
  const { item } = props;
  const [since] = useState(item.rigoSeenAt);
  const unopened = unopenedPosts(item, since);
  const box = item.forYou;
  const fallback = box.next ? null : nextFallback(item);
  if (!box.answer && !box.next && unopened.length === 0 && !fallback) return null;
  const text = props.touch ? "text-base" : "text-sm";
  return (
    <section
      aria-label="For you"
      className={cn(
        "flex flex-col gap-2 rounded-lg border border-info/40 bg-info/5 p-2.5",
        props.touch ? "mb-0" : "mb-3",
      )}
    >
      <div className="flex items-baseline gap-2">
        <h3 className="text-2xs font-semibold tracking-wide text-info uppercase">For you</h3>
        {box.stale ? (
          <span className="text-xs text-warning">
            You wrote since; the agent hasn't updated this
          </span>
        ) : null}
      </div>
      {box.answer ? (
        <div>
          <div className="text-xs text-muted-foreground">
            {box.answerFrom === "note" ? "Agent's reply to your note" : "Answer"}
          </div>
          <p className={cn(text, "whitespace-pre-wrap")}>
            <Linked text={box.answer} />
          </p>
        </div>
      ) : null}
      {unopened.length > 0 ? (
        <div>
          <div className="text-xs text-muted-foreground">Not opened yet ({unopened.length})</div>
          <ul className="flex flex-col">
            {unopened.slice(0, 5).map((comment) => (
              <li key={comment.id} className={cn(text, "flex gap-1.5", props.touch && "py-1")}>
                <span className="shrink-0 font-medium text-info">
                  {KIND_LABEL[comment.kind] ?? "New"}:
                </span>
                <span className="min-w-0 truncate">{firstLine(comment.text)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div>
        <div className="text-xs text-muted-foreground">What you do next</div>
        {box.next ? (
          <p className={cn(text, "font-semibold", box.stale && "text-muted-foreground")}>
            <Linked text={box.next} />
          </p>
        ) : (
          <p
            className={cn(
              text,
              fallback && item.summary.needsYou ? "font-semibold" : "text-muted-foreground",
            )}
          >
            {fallback ?? "Nothing right now."}
          </p>
        )}
      </div>
    </section>
  );
}
