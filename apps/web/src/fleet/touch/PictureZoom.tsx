import { XIcon } from "lucide-react";
import { useState } from "react";

import { ZoomableImage } from "~/components/chat/ZoomableImage";
import { Button } from "~/components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "~/components/ui/dialog";

import { useReleaseFlag } from "../releaseFlags";
import { IPAD_FLAG } from "./ipad";

/**
 * A review's picture opens large on a tap, to fill the screen and pinch to zoom. Before the
 * flag, it opens in a new tab as it always did.
 */
export function PictureZoom(props: {
  readonly src: string;
  readonly alt: string;
  readonly className: string;
  readonly linkClassName?: string;
}) {
  const on = useReleaseFlag(IPAD_FLAG);
  const [open, setOpen] = useState(false);
  const picture = <img src={props.src} alt={props.alt} className={props.className} />;
  if (!on)
    return (
      <a href={props.src} target="_blank" rel="noreferrer" className={props.linkClassName}>
        {picture}
      </a>
    );
  return (
    <>
      <button
        type="button"
        aria-label={`Open larger: ${props.alt}`}
        onClick={() => setOpen(true)}
        className={props.linkClassName ?? "max-w-full cursor-zoom-in"}
      >
        {picture}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup
          variant="media"
          showCloseButton={false}
          className="row-start-1 h-full max-h-[94dvh] w-[96vw] max-w-[96vw] items-center justify-center overflow-visible [--media-height:calc(94dvh-56px)] [--media-width:96vw]"
        >
          <DialogTitle className="sr-only">{props.alt}</DialogTitle>
          <Button
            size="icon"
            variant="media-close"
            className="absolute end-0 top-0 z-20 ipad:size-11"
            onClick={() => setOpen(false)}
            aria-label="Close the picture"
          >
            <XIcon aria-hidden="true" />
          </Button>
          <div className="relative isolate z-10 flex max-h-full max-w-(--media-width) flex-col items-center">
            <ZoomableImage src={props.src} name={props.alt} onError={() => undefined} />
          </div>
        </DialogPopup>
      </Dialog>
    </>
  );
}
