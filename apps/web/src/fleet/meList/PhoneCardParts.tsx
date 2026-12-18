import { EllipsisIcon, KeyboardIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup } from "~/components/ui/sheet";
import { cn } from "~/lib/utils";

import { ReplyBox } from "../phoneNow/phoneParts";
import { laterChoices } from "./meList.logic";
import { PHONE_CARD_ACTION_LABEL, type PhoneCardAction } from "./phoneCard.logic";

const ROW =
  "flex min-h-11 w-full cursor-pointer touch-manipulation items-center rounded-lg border px-3 text-left text-sm active:bg-muted disabled:opacity-60";

/** "Type an answer" on a phone card; the box opens in a bottom sheet only when asked. */
export function TypeAnswerButton(props: {
  readonly busy: boolean;
  readonly afterChoices: boolean;
  readonly onSend: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="sm-touch"
        disabled={props.busy}
        className="touch-manipulation justify-start"
        onClick={() => setOpen(true)}
      >
        <KeyboardIcon aria-hidden /> {props.afterChoices ? "Or type an answer" : "Type an answer"}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetPopup side="bottom" variant="phone" className="max-h-[80dvh] overscroll-contain">
          <div className="flex flex-col gap-2 p-4 pb-safe">
            <h3 className="min-h-8 pe-10 text-base font-semibold">Your answer</h3>
            <ReplyBox
              busy={props.busy}
              autoFocus
              placeholder="Type an answer"
              onSend={(text) => {
                setOpen(false);
                props.onSend(text);
              }}
            />
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}

/** A phone card's ⋯: everything but the choices and the chat link, as a bottom sheet. */
export function CardMoreButton(props: {
  readonly actions: ReadonlyArray<PhoneCardAction>;
  readonly busy: boolean;
  readonly onAction: (action: Exclude<PhoneCardAction, "later">) => void;
  readonly onLater: (until: Date) => void;
}) {
  // The Later times are read when the sheet opens, so an hour is an hour from then.
  const [openedAt, setOpenedAt] = useState<Date | null>(null);
  if (props.actions.length === 0) return null;
  const close = () => setOpenedAt(null);
  return (
    <>
      <Button
        variant="ghost"
        size="icon-xl"
        aria-label="More actions"
        className="touch-manipulation"
        onClick={() => setOpenedAt(new Date())}
      >
        <EllipsisIcon />
      </Button>
      <Sheet open={openedAt !== null} onOpenChange={(open) => !open && close()}>
        <SheetPopup side="bottom" variant="phone" className="max-h-[80dvh] overscroll-contain">
          <div className="flex flex-col gap-2 overflow-y-auto p-4 pb-safe">
            <h3 className="min-h-8 pe-10 text-base font-semibold">More</h3>
            {props.actions.map((action) =>
              action === "later" ? (
                openedAt ? (
                  laterChoices(openedAt, false).map((time) => (
                    <button
                      key={`later:${time.label}`}
                      type="button"
                      disabled={props.busy}
                      className={ROW}
                      onClick={() => {
                        close();
                        props.onLater(time.until);
                      }}
                    >
                      Later: {time.label}
                    </button>
                  ))
                ) : null
              ) : (
                <button
                  key={action}
                  type="button"
                  disabled={props.busy}
                  className={cn(ROW, action === "settled" && "text-muted-foreground")}
                  onClick={() => {
                    close();
                    props.onAction(action);
                  }}
                >
                  {PHONE_CARD_ACTION_LABEL[action]}
                </button>
              ),
            )}
          </div>
        </SheetPopup>
      </Sheet>
    </>
  );
}
