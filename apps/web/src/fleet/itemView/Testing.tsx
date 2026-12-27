import { ChevronRightIcon, ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { PictureZoom } from "../touch/PictureZoom";
import { dayLabel, webLinkLabel } from "../ticketView/waiting.logic";
import { Linked } from "../workItems/LinkedText";
import { imageUrl, type WorkItem } from "../workItems/workItems";
import { itemTesting, type Proof, reviewPictures, RUNG_LABEL, testingLine } from "./testing.logic";

const RUNG_TONE: Record<Proof["rung"], string> = {
  code: "bg-muted text-muted-foreground",
  check: "bg-muted text-muted-foreground",
  e2e: "bg-info/12 text-info-foreground",
  live: "bg-success/12 text-success-foreground",
};

/**
 * the item's Testing section: what the agents proved, with their pictures, and what is his
 * (a review of how a new screen looks, reads and fits; its Pass / Needs changes is below).
 */
export function TestingSection(props: {
  readonly item: WorkItem;
  readonly now: Date;
  /** Held by the item screen when it remembers its folds. */
  readonly open?: boolean;
  readonly onToggle?: () => void;
}) {
  const [own, setOwn] = useState(false);
  const open = props.open ?? own;
  const toggle = props.onToggle ?? (() => setOwn((value) => !value));
  const testing = itemTesting(props.item);
  const { now } = props;
  return (
    <section aria-label="Testing" className="text-xs">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 text-start text-muted-foreground hover:text-foreground"
      >
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
        <span className="font-semibold text-foreground">Testing</span>
        <span className="min-w-0 truncate">{testingLine(testing)}</span>
      </button>
      {open ? (
        <div className="mt-2 flex flex-col gap-3 ps-5">
          <div className="flex flex-col gap-1.5">
            <h3 className="font-semibold text-muted-foreground">What the agents proved</h3>
            {testing.proofs.length === 0 ? (
              <p className="text-muted-foreground">
                Nothing recorded yet. The agents run code tests and walk the screens themselves, and
                put what they saw here.
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {testing.proofs.map((proof) => (
                  <ProofRow key={proof.id} proof={proof} now={now} />
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <h3 className="font-semibold text-muted-foreground">Yours</h3>
            {testing.review.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {testing.review.map((card) => (
                  <li key={card.id} className="text-sm">
                    <span className="font-medium">Your review:</span> {card.judge ?? card.title}
                    {card.preview ? (
                      <a
                        href={card.preview}
                        target="_blank"
                        rel="noreferrer"
                        className="ms-2 inline-flex items-center gap-0.5 text-xs text-info underline-offset-2 hover:underline"
                      >
                        Open the screen <ExternalLinkIcon aria-hidden className="size-3" />
                      </a>
                    ) : null}
                    <span className="block text-xs text-muted-foreground">
                      Pass or Needs changes below. Look at how it looks, reads and fits the work:
                      the agents already proved it works.
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm">{testing.yours}</p>
            )}
            {testing.reviewed.length > 0 ? (
              <ul className="flex flex-col gap-0.5 text-muted-foreground">
                {testing.reviewed.map((past) => (
                  <li key={past.id}>
                    {dayLabel(past.at, now)}: you{" "}
                    <span
                      className={cn(
                        "font-semibold",
                        past.outcome === "pass" ? "text-success-foreground" : "text-destructive",
                      )}
                    >
                      {past.outcome === "pass" ? "passed" : "asked for changes"}
                    </span>
                    {past.title ? ` · ${past.title}` : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

/**
 * What leads a review above its Pass / Needs changes: the one sentence he is judging, and the
 * agent's own end-to-end pictures, so he judges what it looks like knowing it already works.
 */
export function ReviewLead(props: {
  readonly item: Pick<WorkItem, "comments">;
  readonly judge: string | null;
  readonly cantShow?: string | null;
}) {
  const shots = reviewPictures(props.item);
  if (!props.judge && !shots && !props.cantShow) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {props.judge ? (
        <p className="text-sm">
          <span className="font-semibold">What you're judging:</span> {props.judge}
        </p>
      ) : null}
      {props.cantShow ? (
        <p className="rounded-md bg-warning/10 px-2 py-1 text-xs text-warning-foreground">
          <span className="font-semibold">The preview can't show:</span> {props.cantShow}
        </p>
      ) : null}
      {shots ? (
        <figure className="flex flex-col gap-1">
          <div className="flex gap-1.5 overflow-x-auto pb-0.5">
            {shots.images.map((id) => (
              <PictureZoom
                key={id}
                src={imageUrl(id)}
                alt={`Agent's screenshot: ${shots.text}`}
                linkClassName="shrink-0 cursor-zoom-in"
                className="h-28 max-w-48 rounded-md border object-cover object-top"
              />
            ))}
          </div>
          <figcaption className="text-xs text-muted-foreground">
            The agent walked it and it works: <Linked text={shots.text} label={webLinkLabel} />
          </figcaption>
        </figure>
      ) : null}
    </div>
  );
}

function ProofRow(props: { readonly proof: Proof; readonly now: Date }) {
  const { proof } = props;
  return (
    <li className="flex flex-col gap-1">
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span
          className={cn(
            "rounded-full px-1.5 text-2xs font-semibold whitespace-nowrap",
            RUNG_TONE[proof.rung],
          )}
        >
          {RUNG_LABEL[proof.rung]}
        </span>
        <span className="min-w-0 text-sm text-foreground">
          <Linked text={proof.text} label={webLinkLabel} />
        </span>
        <span className="text-muted-foreground">{dayLabel(proof.at, props.now)}</span>
      </p>
      {proof.result ? (
        <p className="line-clamp-2 font-mono text-2xs text-muted-foreground">{proof.result}</p>
      ) : null}
      {proof.audit ? <p className="text-muted-foreground">{proof.audit}</p> : null}
      {proof.images.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {proof.images.map((id) => (
            <PictureZoom
              key={id}
              src={imageUrl(id)}
              alt={`Screenshot: ${proof.text}`}
              linkClassName="cursor-zoom-in"
              className="h-24 max-w-40 rounded-md border object-cover object-top"
            />
          ))}
        </div>
      ) : null}
    </li>
  );
}
