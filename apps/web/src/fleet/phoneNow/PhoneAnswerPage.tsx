import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, MicIcon, MonitorIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";

import { MaybeSettledTag } from "../needs/MaybeSettledTag";
import { refreshNeeds } from "../needs/needsData";
import { useDictation } from "../workItems/dictation";
import { changeWorkItems } from "../workItems/workItemsStore";
import { type Ask, asksByChat, refreshPhoneNow, usePhoneNow } from "./phoneNowData";
import { failToast, PhoneTopBar } from "./phoneParts";

const refresh = () => Promise.all([refreshPhoneNow(), refreshNeeds()]);

/**
 * Fleet fork (#2): the phone's Answer tab. Questions agents are waiting on, one chat at a time and
 * one question per screen: tap a choice or say it, "Send and next", or "Not doable from my phone"
 * to leave it for the computer.
 */
export function PhoneAnswerPage() {
  const { asks } = usePhoneNow();
  const chats = asksByChat(asks);
  const [chosen, setChosen] = useState<string | null>(null);
  const picked =
    chats.find((chat) => chat.threadId === chosen) ?? (chats.length === 1 ? chats[0] : null);

  if (chats.length === 0)
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <PhoneTopBar title={<h1>Answer</h1>} />
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <CheckIcon className="size-8 text-success" />
          <p className="text-base font-semibold">No questions waiting</p>
          <p className="text-sm text-muted-foreground">
            When a chat asks you something, it lines up here.
          </p>
        </div>
      </div>
    );
  if (!picked)
    return (
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <PhoneTopBar title={<h1>Answer</h1>} />
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-2 pb-6">
          <p className="text-xs text-muted-foreground">Chats waiting on your answers.</p>
          <ul className="flex flex-col gap-2">
            {chats.map((chat) => (
              <li key={chat.threadId}>
                <button
                  type="button"
                  onClick={() => setChosen(chat.threadId)}
                  className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-l-4 border-l-guest bg-card px-3 py-3 text-left active:bg-muted"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-guest font-bold text-white">
                    {chat.asks.length}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">
                      {chat.chat ?? chat.app ?? "A chat"}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {chat.asks[0]?.text}
                    </span>
                  </span>
                  <ChevronRightIcon className="size-5 text-muted-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  return (
    <AnswerRun
      key={picked.threadId}
      title={picked.chat ?? picked.app ?? "A chat"}
      asks={picked.asks}
      onBack={chats.length > 1 ? () => setChosen(null) : null}
    />
  );
}

function AnswerRun(props: {
  readonly title: string;
  readonly asks: ReadonlyArray<Ask>;
  readonly onBack: (() => void) | null;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [answered, setAnswered] = useState<ReadonlyArray<string>>([]);
  const [choice, setChoice] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const dictation = useDictation((spoken) =>
    setText((current) => (current ? `${current} ${spoken}` : spoken)),
  );
  const left = props.asks.filter((ask) => !skipped.has(ask.id));
  const ask = left[0] ?? null;
  const total = props.asks.length + answered.length;
  const position = answered.length + (props.asks.length - left.length) + 1;

  const next = () => {
    setChoice(null);
    setText("");
    dictation.stop();
  };
  const send = (body: Record<string, unknown>, done: () => void) => {
    if (!ask) return;
    setBusy(true);
    void changeWorkItems(ask.threadId, body)
      .then(() => {
        done();
        next();
        return refresh();
      })
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const answer = text.trim() || choice;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PhoneTopBar
        bordered
        start={
          props.onBack ? (
            <Button
              size="icon-xl"
              variant="ghost"
              aria-label="Back"
              className="-ms-2 shrink-0"
              onClick={props.onBack}
            >
              <ChevronLeftIcon />
            </Button>
          ) : null
        }
        title={<span className="text-base font-semibold">{props.title}</span>}
        end={
          ask ? (
            <span className="shrink-0 pe-2 text-sm text-muted-foreground">
              {position} of {total}
            </span>
          ) : null
        }
      />
      {!ask ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <CheckIcon className="size-8 text-success" />
          <p className="text-base font-semibold">
            {answered.length > 0 ? "All answered" : "Nothing left here"}
          </p>
          {skipped.size > 0 ? (
            <Button variant="outline" onClick={() => setSkipped(new Set())}>
              Show the {skipped.size} you skipped
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span className="min-w-0 truncate">
                Work Item #{ask.item.number} · {ask.item.title}
              </span>
              {ask.maybeSettled ? <MaybeSettledTag /> : null}
            </p>
            <h1 className="text-lg leading-snug font-semibold whitespace-pre-wrap">{ask.text}</h1>
            {ask.options.length > 0 ? (
              <div className="flex flex-col gap-2">
                {ask.options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={choice === option}
                    onClick={() => {
                      setChoice(choice === option ? null : option);
                      setText("");
                    }}
                    className={cn(
                      "min-h-12 cursor-pointer rounded-xl border-2 px-3 py-2.5 text-left text-base",
                      choice === option ? "border-primary bg-primary/10" : "border-border bg-card",
                    )}
                  >
                    {option}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex items-end gap-1.5">
              <Textarea
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  if (event.target.value) setChoice(null);
                }}
                placeholder="Or answer in your own words"
                className="min-h-11 flex-1"
              />
              {dictation.supported ? (
                <Button
                  type="button"
                  size="icon-xl"
                  variant={dictation.listening ? "destructive" : "outline"}
                  aria-label={dictation.listening ? "Stop dictating" : "Dictate"}
                  onClick={dictation.toggle}
                >
                  <MicIcon />
                </Button>
              ) : null}
            </div>
            <Button
              variant="ghost"
              className="h-11"
              disabled={busy}
              onClick={() =>
                send(
                  {
                    op: "not-phone",
                    item: ask.item.id,
                    ...(ask.question ? { question: ask.question } : {}),
                  },
                  () => {},
                )
              }
            >
              <MonitorIcon /> Not doable from my phone
            </Button>
            {answered.length > 0 ? (
              <p className="truncate text-xs text-muted-foreground">
                Answered {answered.length}: "{answered.at(-1)}" ✓
              </p>
            ) : null}
          </div>
          <footer className="grid grid-cols-[auto_1fr] gap-2 border-t p-3">
            <Button
              size="lg"
              variant="outline"
              className="h-12"
              disabled={busy}
              onClick={() => {
                setSkipped(new Set([...skipped, ask.id]));
                next();
              }}
            >
              Skip
            </Button>
            <Button
              size="lg"
              className="h-12"
              disabled={busy || !answer}
              onClick={() =>
                answer &&
                send(
                  ask.question
                    ? { op: "answer", item: ask.item.id, question: ask.question, answer }
                    : { op: "block-answer", item: ask.item.id, answer },
                  () => setAnswered([...answered, answer]),
                )
              }
            >
              Send and next <ChevronRightIcon />
            </Button>
          </footer>
        </>
      )}
    </div>
  );
}
