import { ListPlusIcon, MicIcon, OctagonAlertIcon, SkipForwardIcon } from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { Textarea } from "~/components/ui/textarea";
import { toastManager } from "~/components/ui/toast";

import { useDictation } from "../workItems/dictation";
import { SheetFrame } from "../phoneNow/NeedSheet";
import { failToast } from "../phoneNow/phoneParts";
import { usePhonePictures } from "../phoneNow/phonePictures";
import { type Delivery, messageAgent } from "./phoneReposData";
import { Tip } from "../TipButton";
import { settle } from "../settle";

export interface MessageTarget {
  readonly app: string;
  /** "Developer", or the chat's title. */
  readonly name: string;
  /** The agent's chat; null when it has none yet (only the backlog is offered). */
  readonly threadId: string | null;
}

const SENT: Record<Delivery, string> = {
  next: "Sent: it's next for the agent",
  now: "Sent: the agent stops and does it now",
  backlog: "On the backlog, in Next",
};

/**
 * Fleet fork (#8): tell an agent something from the phone. Say or type it, add a photo,
 * screenshot or mark-up, then pick how it lands: "Do it next" (a Work Item it's told about after
 * what it's on), "Stop and do this now" (the same, interrupting), or "Just put it on the backlog".
 */
export function MessageAgentSheet(props: {
  readonly target: MessageTarget | null;
  readonly onClose: () => void;
  /** The desktop repo page (#11) opens it as a side panel; the phone, from the bottom. */
  readonly side?: "bottom" | "right";
}) {
  const body = useRef<HTMLDivElement>(null);
  return (
    <Sheet open={props.target !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup
        side={props.side ?? "bottom"}
        showCloseButton={false}
        className={props.side === "right" ? "w-[30rem] max-w-[calc(100vw-3rem)]" : "max-h-[92dvh]"}
        variant={props.side === "right" ? "default" : "phone"}
        initialFocus={body}
      >
        {props.target ? (
          <MessageBody ref={body} target={props.target} onClose={props.onClose} />
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}

function MessageBody({
  ref,
  ...props
}: {
  readonly ref: React.Ref<HTMLDivElement>;
  readonly target: MessageTarget;
  readonly onClose: () => void;
}) {
  const { target } = props;
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const pictures = usePhonePictures();
  const dictation = useDictation((spoken) =>
    setText((current) => (current ? `${current} ${spoken}` : spoken)),
  );
  const ready = text.trim().length > 0 && !pictures.uploading && !busy;
  const send = async (delivery: Delivery) => {
    if (!ready) return;
    dictation.stop();
    setBusy(true);
    await settle(
      async () => {
        try {
          await messageAgent({
            app: target.app,
            threadId: target.threadId,
            text: text.trim(),
            delivery,
            images: pictures.ids,
          });
          toastManager.add({ type: "success", title: SENT[delivery] });
          setText("");
          pictures.clear();
          props.onClose();
        } catch (error) {
          failToast(error);
        }
      },
      () => {
        setBusy(false);
      },
    );
  };
  return (
    <SheetFrame ref={ref}>
      <SheetTitle>
        Message {target.name}
        <span className="block text-xs font-normal text-muted-foreground">{target.app}</span>
      </SheetTitle>
      <div className="flex items-end gap-1.5">
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="What should it do?"
          aria-label="Message"
          className="min-h-24 flex-1"
        />
        {dictation.supported ? (
          <Tip tip={dictation.listening ? "Stop dictating" : "Dictate"}>
            <Button
              type="button"
              size="icon-xl"
              variant={dictation.listening ? "destructive" : "outline"}
              aria-label={dictation.listening ? "Stop dictating" : "Dictate"}
              onClick={dictation.toggle}
            >
              <MicIcon />
            </Button>
          </Tip>
        ) : null}
      </div>
      {pictures.buttons}
      {pictures.thumbnails}
      {pictures.markup ? createPortal(pictures.markup, document.body) : null}
      <div className="flex flex-col gap-2">
        {target.threadId ? (
          <>
            <Button size="xl" disabled={!ready} onClick={() => void send("next")}>
              <SkipForwardIcon /> Do it next
            </Button>
            <Button
              size="xl"
              variant="destructive-outline"
              disabled={!ready}
              onClick={() => void send("now")}
            >
              <OctagonAlertIcon /> Stop and do this now
            </Button>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            This agent has no chat yet: start one from the repo page, or put it on the backlog.
          </p>
        )}
        <Button size="xl" variant="outline" disabled={!ready} onClick={() => void send("backlog")}>
          <ListPlusIcon /> Just put it on the backlog
        </Button>
      </div>
    </SheetFrame>
  );
}
