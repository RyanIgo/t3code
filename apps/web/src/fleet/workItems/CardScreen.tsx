import type { EnvironmentId } from "@t3tools/contracts";
import { ExternalLinkIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { machineAppUrl } from "../review/appLinks";
import { useMachineStatus } from "../review/useMachineStatus";
import { PictureZoom } from "../touch/PictureZoom";
import { imageUrl } from "./workItems";

/** The release flag for cards that open the exact screen, with its picture and check. */
export const EXACT_SCREEN_FLAG = "aa01bc03123c";

/** What a card says about its check: only a page the tool opened and saw is ever "checked". */
function checkedLabel(card: {
  readonly checkedAt: string | null;
  readonly unchecked: string | null;
  readonly live?: boolean;
}): string {
  const at = card.checkedAt === null ? Number.NaN : Date.parse(card.checkedAt);
  if (Number.isNaN(at))
    return `Not checked automatically: ${card.unchecked ?? "posted before cards were checked"}`;
  const time = new Date(at).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Checked on the ${card.live === true ? "live app" : "preview"} ${time}`;
}

/**
 * Fleet fork: a test card's way in, the same on the item, the phone and the review queue: one
 * "Open the screen" button, the picture of what to look for, and whether the page was checked. A
 * localhost link opens at the chat's machine's own address, so it works from another device.
 */
export function CardScreen(props: {
  readonly link: string | null;
  readonly images: ReadonlyArray<string>;
  readonly checkedAt: string | null;
  readonly unchecked: string | null;
  /** The card's link is the live app (a check after the deploy), not a preview. */
  readonly live?: boolean;
  readonly environmentId: string | null;
  /** Opens the card's own link beside the item instead of a new tab. */
  readonly onOpen?: (url: string) => void;
  readonly large?: boolean;
}) {
  const { link, onOpen } = props;
  const { machine, baseUrl } = useMachineStatus(props.environmentId as EnvironmentId | null);
  const reachable = link === null ? null : machineAppUrl(link, baseUrl);
  return (
    <div className="flex flex-col items-start gap-1.5" data-card-screen="">
      {link ? (
        <Button
          size={props.large ? "xl" : "sm"}
          variant="outline"
          className={props.large ? "w-full" : undefined}
          render={
            <a
              href={reachable ?? link}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                if (!onOpen || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
                  return;
                event.preventDefault();
                onOpen(link);
              }}
            />
          }
        >
          <ExternalLinkIcon /> Open the screen
        </Button>
      ) : null}
      {link && reachable === null && !onOpen ? (
        <p className="text-xs text-muted-foreground">Opens only on {machine} itself.</p>
      ) : null}
      {props.images.map((id) => (
        <PictureZoom
          key={id}
          src={imageUrl(id)}
          alt="What you should see on the screen"
          linkClassName="max-w-full cursor-zoom-in"
          className={cn(
            "max-w-full rounded-md border object-contain",
            props.large ? "max-h-56" : "max-h-32",
          )}
        />
      ))}
      <p className="text-xs text-muted-foreground">{checkedLabel(props)}</p>
    </div>
  );
}
