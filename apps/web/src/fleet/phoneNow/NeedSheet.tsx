import { AlarmClockIcon, MonitorIcon, XIcon } from "lucide-react";
import { type Ref, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "~/components/ui/sheet";
import { cn } from "~/lib/utils";

import { NEED_LABEL, type Need, refreshNeeds } from "../needs/needsData";
import { timeAgo } from "../workItems/workItems";
import { changeWorkItems } from "../workItems/workItemsStore";
import { needWhere, phoneSnoozeTimes, refreshPhoneNow } from "./phoneNowData";
import { failToast, ReplyBox, useOpenChat, WhereTag } from "./phoneParts";

export const needLabel = (need: Need) =>
  need.deploy !== undefined ? "Deploy failed" : NEED_LABEL[need.kind];

/**
 * Fleet fork (#2): tap an urgent row on the phone's Now. The full ask, its choices as big buttons
 * (greyed when it needs a computer), a reply by typing or mic, Snooze, Dismiss and Open the chat.
 */
export function NeedSheet(props: {
  readonly need: Need | null;
  readonly now: Date;
  readonly onClose: () => void;
}) {
  // Focus the sheet itself, not the reply box: on a phone that would pop the keyboard over it.
  const body = useRef<HTMLDivElement>(null);
  return (
    <Sheet open={props.need !== null} onOpenChange={(open) => !open && props.onClose()}>
      <SheetPopup
        side="bottom"
        showCloseButton={false}
        className="max-h-[88dvh]"
        initialFocus={body}
      >
        {props.need ? (
          <NeedSheetBody ref={body} need={props.need} now={props.now} onClose={props.onClose} />
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}

function NeedSheetBody({
  ref,
  ...props
}: {
  readonly ref: Ref<HTMLDivElement>;
  readonly need: Need;
  readonly now: Date;
  readonly onClose: () => void;
}) {
  const { need } = props;
  const where = needWhere(need);
  const computer = where === "computer";
  const [busy, setBusy] = useState(false);
  const openChat = useOpenChat();
  const act = (body: Record<string, unknown>) => {
    setBusy(true);
    void changeWorkItems(need.threadId, body)
      .then(() => Promise.all([refreshPhoneNow(), refreshNeeds()]))
      .then(props.onClose)
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const answer = (text: string) => act({ op: "block-answer", item: need.item?.id, answer: text });
  const dismiss = () =>
    need.deploy !== undefined
      ? act({ op: "deploy-ack", deploy: need.deploy })
      : act({ op: "block-answer", item: need.item?.id, answer: "Dismissed from the phone" });
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="flex min-h-0 flex-col overflow-y-auto pb-safe scrollbar-gutter-both outline-none"
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/30" />
        <div className="flex items-center gap-1.5 text-xs">
          <span
            className={cn(
              "shrink-0 rounded-full px-1.5 font-semibold whitespace-nowrap",
              need.urgent ? "bg-destructive/15 text-destructive" : "bg-warning/15 text-warning",
            )}
          >
            {needLabel(need)}
          </span>
          <span className="min-w-0 truncate text-muted-foreground">
            {[need.chat ?? need.app, need.item ? `Work Item #${need.item.number}` : null]
              .filter(Boolean)
              .join(" · ")}
          </span>
          <span className="ms-auto">
            <WhereTag where={where} />
          </span>
        </div>
        <SheetTitle>{need.item?.title ?? need.chat ?? "Needs you"}</SheetTitle>
        <p className="text-sm whitespace-pre-wrap">{need.text}</p>
        <p className="text-xs text-muted-foreground">{timeAgo(need.at, props.now)}</p>
        {computer ? (
          <div className="flex items-start gap-2 rounded-lg border border-dashed bg-muted/40 p-3 text-sm">
            <MonitorIcon className="mt-0.5 size-4 shrink-0" />
            <span>Get to a computer for this one. Snooze it until then, or dismiss it.</span>
          </div>
        ) : null}
        {need.options.length > 0 ? (
          <div className="flex flex-col gap-2">
            {need.options.map((option) => (
              <Button
                key={option}
                size="lg"
                className="h-12 justify-start"
                variant={computer ? "outline" : "default"}
                disabled={busy || computer}
                onClick={() => answer(option)}
              >
                {option}
              </Button>
            ))}
          </div>
        ) : null}
        {need.item ? (
          <ReplyBox busy={busy} onSend={answer} placeholder="Or reply in your own words…" />
        ) : null}
        {need.item ? (
          <div className="flex flex-col gap-1.5">
            <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <AlarmClockIcon className="size-3.5" /> Snooze
            </span>
            <div className="flex gap-1.5">
              {phoneSnoozeTimes(props.now).map((time) => (
                <Button
                  key={time.label}
                  variant="outline"
                  size="lg"
                  className="h-11 flex-auto"
                  disabled={busy}
                  onClick={() =>
                    act({ op: "snooze", item: need.item?.id, until: time.until.toISOString() })
                  }
                >
                  {time.label}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {!computer && need.item && need.kind === "question" ? (
          <Button
            variant="ghost"
            className="h-11"
            disabled={busy}
            onClick={() => act({ op: "not-phone", item: need.item?.id })}
          >
            <MonitorIcon /> Not doable from my phone
          </Button>
        ) : null}
        <div className="grid grid-cols-2 gap-1.5">
          <Button variant="outline" size="lg" className="h-11" disabled={busy} onClick={dismiss}>
            <XIcon /> Dismiss
          </Button>
          <Button
            variant="secondary"
            size="lg"
            className="h-11"
            onClick={() => {
              props.onClose();
              openChat(need.threadId, need.environmentId);
            }}
          >
            Open the chat
          </Button>
        </div>
      </div>
    </div>
  );
}
