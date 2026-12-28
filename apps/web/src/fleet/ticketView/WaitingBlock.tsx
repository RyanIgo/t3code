import { ChevronRightIcon, ExternalLinkIcon, MonitorIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { useTablet } from "../touch/ipad";
import { CardScreen } from "../workItems/CardScreen";
import { Linked, RichText } from "../workItems/LinkedText";
import type { AskButton } from "./askButton.logic";
import { type WaitingAsk, type WaitingLink, waitingKicker, webLinkLabel } from "./waiting.logic";

function Part(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-xs font-semibold text-muted-foreground">{props.title}</h3>
      {props.children}
    </section>
  );
}

/**
 * Fleet fork: the one thing waiting on Rigo, with enough to answer it on the spot: the ask, why
 * it's needed, the background, the steps or choices, what passing looks like, the answer buttons
 * and its links. Shared by the ticket screen and a Work Item; `children` is the
 * response area.
 */
export function WaitingBlock(props: {
  readonly ask: WaitingAsk;
  /** Its place among everything waiting, and how to see the next one. */
  readonly turn: number;
  readonly count: number;
  /** Under the item screen's Waiting on you heading: the kicker leaves those words out. */
  readonly inSlot?: boolean;
  readonly onNext: () => void;
  /**
   * The choices are picked in `children`, so they aren't listed here as well, and a test's screen
   * comes first, where it shows without scrolling.
   */
  readonly choicesBelow?: boolean;
  readonly environmentId: string | null;
  readonly phone?: boolean;
  /** Which Work Item asks, under the kicker; left out when the screen's own subject does. */
  readonly from?: ReactNode;
  /** Its Work Item and chat, after the links the ask itself names. */
  readonly places?: ReactNode;
  readonly onOpenScreen?: ((url: string) => void) | undefined;
  /** The page the ask is about, as the button it leads with. */
  readonly button?: AskButton | null;
  /** Shown just above the answer, scrolling with the ask so the sticky answer stays short. */
  readonly lead?: ReactNode;
  readonly children: ReactNode;
}) {
  const { ask } = props;
  // An iPad opens the preview itself, so a review never waits for a computer there.
  const tablet = useTablet();
  const screen =
    ask.card?.kind === "test" ? (
      <CardScreen
        link={ask.card.preview}
        images={ask.card.images}
        checkedAt={ask.card.checkedAt ?? null}
        unchecked={ask.card.unchecked ?? null}
        live={ask.card.live === true}
        environmentId={props.environmentId}
        {...(props.onOpenScreen ? { onOpen: props.onOpenScreen } : {})}
        large={props.phone === true}
      />
    ) : null;
  return (
    <section
      aria-label="Waiting on you"
      className="rounded-xl border border-warning/50 bg-warning/6 text-sm"
    >
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-warning-foreground">
          <span className="min-w-0 flex-1">
            {waitingKicker(tablet ? { ...ask, where: null } : ask, props.inSlot === true)}
          </span>
          {props.count > 1 ? (
            <Button size="xs" variant="ghost" onClick={props.onNext}>
              {props.turn + 1} of {props.count} · Next <ChevronRightIcon />
            </Button>
          ) : null}
        </div>
        {props.from ? <p className="-mt-2 text-xs">{props.from}</p> : null}
        <h2 className="text-base leading-snug font-semibold">
          <Linked text={ask.ask} label={webLinkLabel} />
        </h2>
        {props.button ? (
          <Button
            size={props.phone ? "lg" : "sm"}
            className="self-start ipad:h-11"
            render={<a href={props.button.url} target="_blank" rel="noreferrer" />}
          >
            {props.button.label} <ExternalLinkIcon aria-hidden />
          </Button>
        ) : null}
        {props.phone && !tablet && ask.where === "computer" ? (
          <p className="flex gap-2 rounded-md border bg-background p-2.5">
            <MonitorIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            {ask.kind === "test"
              ? `This one needs your computer: the preview runs there. Read it here, then press Pass or Needs changes when you've looked.`
              : "This one needs your computer. Read it here, then answer when you've looked."}
          </p>
        ) : null}
        {props.choicesBelow ? screen : null}
        {ask.detail ? <RichText text={ask.detail} /> : null}
        {ask.why ? (
          <Part title="Why it's needed">
            <p>
              <Linked text={ask.why} label={webLinkLabel} />
            </p>
          </Part>
        ) : null}
        {ask.background.length > 0 ? (
          <Part title="Background">
            {ask.background.map((line) => (
              <p key={line}>
                <Linked text={line} label={webLinkLabel} />
              </p>
            ))}
          </Part>
        ) : null}
        {ask.steps.length > 0 ? (
          <Part title="Steps">
            <ol className="flex list-decimal flex-col gap-0.5 ps-5">
              {ask.steps.map((step) => (
                <li key={step}>
                  <Linked text={step} label={webLinkLabel} />
                </li>
              ))}
            </ol>
          </Part>
        ) : null}
        {ask.pass ? (
          <Part title="Passing looks like">
            <RichText text={ask.pass} />
          </Part>
        ) : null}
        {props.choicesBelow ? null : screen}
        {!props.choicesBelow && ask.choices.some((choice) => choice.does || choice.rec) ? (
          <Part title="Choices">
            <ul className="flex flex-col gap-1.5">
              {ask.choices.map((choice) => (
                <li
                  key={choice.label}
                  className={cn(
                    "rounded-md border bg-background px-2.5 py-2",
                    choice.rec && "border-primary/60",
                  )}
                >
                  <span className="font-semibold">{choice.label}</span>
                  {choice.rec ? (
                    <span className="ms-2 rounded-full bg-primary/10 px-1.5 py-px text-2xs font-semibold text-primary">
                      Agent's pick
                    </span>
                  ) : null}
                  {choice.does ? <p className="text-muted-foreground">{choice.does}</p> : null}
                </li>
              ))}
            </ul>
          </Part>
        ) : null}
      </div>
      {props.lead ? <div className="px-3.5 pb-2.5">{props.lead}</div> : null}
      {/* A long ask scrolls; its answer stays in view while any of it is on screen. */}
      <div className="sticky bottom-0 border-y border-warning/40 bg-background px-3.5 py-2.5 last:rounded-b-xl last:border-b-0">
        {props.children}
      </div>
      {ask.links.length > 0 || props.places ? (
        <p className="flex flex-wrap gap-x-3 gap-y-1 px-3.5 py-2.5 text-xs text-muted-foreground">
          Links:
          {ask.links.map((link) => (
            <WebLink key={link.url} link={link} />
          ))}
          {props.places}
        </p>
      ) : null}
    </section>
  );
}

function WebLink(props: { readonly link: WaitingLink }) {
  return (
    <a
      href={props.link.url}
      target="_blank"
      rel="noreferrer"
      className="text-info underline-offset-2 hover:underline"
    >
      {props.link.label}
    </a>
  );
}
