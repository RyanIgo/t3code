import { CheckIcon, ChevronRightIcon, ExternalLinkIcon, RocketIcon } from "lucide-react";

import { Button } from "~/components/ui/button";

import { useOpenItem } from "../desktopHome/desktopParts";
import { linkClick } from "../fleetLinks";
import { useReleaseFlag } from "../releaseFlags";
import { useDeploysLink } from "../workItems/RepoReleases";
import { RELEASE_SCREEN_FLAG } from "../workItems/releaseScreen";
import { chatName } from "../phoneNeeds/phoneNeedsData";
import { Linked } from "../workItems/LinkedText";
import { type CardOpeners, EntryCard } from "./EntryCard";
import { TURN_LABEL, type TurnRow } from "./yourTurn.logic";

/**
 * Your turn: one list of what waits on Rigo (questions, reviews, sketches), the most blocked work
 * first. Each row says what his answer unblocks; nothing held or stuck with an agent is here.
 */
export function YourTurnList(props: {
  readonly rows: ReadonlyArray<TurnRow>;
  readonly computer: boolean;
  readonly openKey: string | null;
  readonly openers: CardOpeners;
}) {
  // Always the item's own page, where the decision is made; never the phone's pop-up.
  const goToItem = useOpenItem();
  const oneScreen = useReleaseFlag(RELEASE_SCREEN_FLAG);
  const deploys = useDeploysLink();
  if (props.rows.length === 0)
    return (
      <p className="flex items-center gap-2 rounded-xl border bg-card p-3 text-sm text-muted-foreground">
        <CheckIcon className="size-4 shrink-0 text-success" aria-hidden />
        Nothing is your turn.
      </p>
    );
  return (
    <ol
      aria-label="Your turn"
      // Two columns once the list has a page's width (an iPad in portrait).
      className="flex min-w-0 flex-col gap-3 ipad:@2xl:grid ipad:@2xl:grid-cols-2 ipad:@2xl:items-start"
    >
      {props.rows.map((row) => (
        <li key={row.key} className="flex min-w-0 flex-col gap-1">
          {row.card?.item && row.card.item.number > 0 && row.card.threadId ? (
            <button
              type="button"
              className="flex items-start gap-1 px-1 text-left text-xs leading-snug wrap-anywhere text-muted-foreground hover:text-foreground hover:underline"
              onClick={() =>
                goToItem(
                  { threadId: row.card!.threadId!, environmentId: row.card!.environmentId },
                  row.card!.item!.number,
                )
              }
            >
              <span className="min-w-0">{placeOf(row)}</span>
              <ChevronRightIcon className="mt-px size-3.5 shrink-0" aria-hidden />
            </button>
          ) : (
            <p className="px-1 text-xs leading-snug wrap-anywhere text-muted-foreground">
              {placeOf(row)}
            </p>
          )}
          {row.card ? (
            <EntryCard
              card={row.card}
              computer={props.computer}
              active={row.card.key === props.openKey}
              openers={props.openers}
              turn={{ label: TURN_LABEL[row.kind], unblocks: row.unblocks }}
            />
          ) : row.sketch ? (
            <SketchCard row={row} />
          ) : null}
          {oneScreen && row.kind === "release" && row.card?.threadId ? (
            <Button
              size="sm"
              variant="outline"
              className="self-start ipad:h-11"
              render={
                <a
                  href={deploys.hrefOf(row.card.threadId, row.card.environmentId)}
                  onClick={linkClick(() =>
                    deploys.open(row.card!.threadId!, row.card!.environmentId),
                  )}
                />
              }
            >
              <RocketIcon aria-hidden /> Open Deploys
            </Button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function placeOf(row: TurnRow): string {
  const item = row.card?.item ?? row.sketch?.item ?? null;
  const chat = row.card
    ? row.card.chatName
    : row.sketch
      ? chatName(row.sketch.chat, row.sketch.app)
      : "";
  return [chat, item && item.number > 0 ? `#${item.number} ${item.title}` : null]
    .filter(Boolean)
    .join(" · ");
}

/** A sketch round to mark: what to look at, what it unblocks, and the page. */
export function SketchCard(props: { readonly row: TurnRow }) {
  const sketch = props.row.sketch!;
  const text = sketch.link ? sketch.text.replace(sketch.link, "").trim() : sketch.text;
  return (
    <article
      aria-label={`Sketch: ${text}`}
      className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-l-4 border-l-info bg-card px-3 py-2.5"
    >
      <span className="w-fit rounded-full bg-info/12 px-1.5 text-2xs leading-4 font-semibold text-info-foreground">
        {TURN_LABEL.sketch}
      </span>
      <p className="text-sm leading-snug font-semibold wrap-anywhere whitespace-pre-wrap">
        <Linked text={text} />
      </p>
      <p className="text-xs leading-snug wrap-anywhere text-muted-foreground">
        <span className="font-medium text-foreground">Unblocks:</span> {props.row.unblocks}
      </p>
      <p className="text-xs text-muted-foreground">
        Mark only what should change; an unmarked screen is fine as shown.
      </p>
      {sketch.link ? (
        <Button
          size="sm"
          className="self-start ipad:h-11"
          render={<a href={sketch.link} target="_blank" rel="noreferrer" />}
        >
          Open the sketch <ExternalLinkIcon aria-hidden />
        </Button>
      ) : null}
    </article>
  );
}
