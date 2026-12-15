import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, MicIcon, MonitorIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";

import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";

import { MaybeSettledTag } from "../needs/MaybeSettledTag";
import { needContext, needLink, needSourceText, refreshNeeds } from "../needs/needsData";
import { NeedChoices, NeedTypeBadge, NeedWhyRec } from "../needs/NeedTypeBadge";
import { OpenNeedLink } from "../needs/OpenNeedLink";
import { PhoneSignInCard } from "../signIn/PhoneSignIn";
import { useDictation } from "../workItems/dictation";
import { changeWorkItems } from "../workItems/workItemsStore";
import { type Ask, asksByChat, usePhoneNow } from "./phoneNowData";
import { failToast, PhoneTopBar } from "./phoneParts";

const refresh = () => refreshNeeds();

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
                      {needSourceText(chat.asks[0] ?? chat)}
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
      title={needSourceText(picked.asks[0] ?? picked)}
      asks={picked.asks}
      onBack={chats.length > 1 ? () => setChosen(null) : null}
    />
  );
}

/**
 * One chat's questions, one per screen. The desktop home (#11) draws it in its side panel: no
 * "not doable from my phone", 1–9 picks a choice, Enter sends, and after the last answer it
 * moves on (`onDone`).
 */
export function AnswerRun(props: {
  readonly title: string;
  readonly asks: ReadonlyArray<Ask>;
  readonly onBack: (() => void) | null;
  readonly desktop?: boolean;
  readonly end?: ReactNode;
  readonly onDone?: () => void;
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
  const sendAnswer = () => {
    if (!ask || !answer || busy) return;
    const last = left.length === 1;
    send(
      ask.chatAsk !== undefined
        ? { op: "chat-ask-answer", chatAsk: ask.chatAsk, answer }
        : ask.question
          ? { op: "answer", item: ask.item.id, question: ask.question, answer }
          : { op: "block-answer", item: ask.item.id, answer },
      () => {
        setAnswered([...answered, answer]);
        if (last) props.onDone?.();
      },
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!props.desktop || !ask || event.metaKey || event.ctrlKey || event.altKey) return;
    const typing = event.target instanceof HTMLTextAreaElement;
    if (!typing && /^[1-9]$/.test(event.key)) {
      const option = ask.options[Number(event.key) - 1];
      if (option) {
        event.preventDefault();
        setChoice(choice === option ? null : option);
        setText("");
      }
    } else if (event.key === "Enter" && !event.shiftKey && (!typing || !text.includes("\n"))) {
      event.preventDefault();
      sendAnswer();
    }
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-background"
      onKeyDown={props.desktop ? onKeyDown : undefined}
    >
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
          <>
            {ask ? (
              <span className="shrink-0 pe-2 text-sm text-muted-foreground">
                {position} of {total}
              </span>
            ) : null}
            {props.end}
          </>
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
            {/* Answers count as Rigo's only once this device is signed in. */}
            <PhoneSignInCard />
            <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              {ask.type ? <NeedTypeBadge type={ask.type} /> : null}
              {/* Who is asking, in full: repo › agent › Work Item. */}
              <span className="min-w-0">{needContext(ask)}</span>
              {ask.maybeSettled ? <MaybeSettledTag /> : null}
              <span className="ms-auto">
                <OpenNeedLink link={needLink(ask)} />
              </span>
            </p>
            <h1 className="text-lg leading-snug font-semibold whitespace-pre-wrap">{ask.text}</h1>
            <NeedWhyRec why={ask.why} rec={ask.rec} />
            <NeedChoices choices={ask.choices} changes={ask.changes} alsoFrom={ask.alsoFrom} />
            {ask.options.length > 0 ? (
              <div className="flex flex-col gap-2">
                {ask.options.map((option, index) => (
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
                    {props.desktop && index < 9 ? (
                      <span className="me-2 inline-flex size-5 items-center justify-center rounded border text-xs text-muted-foreground">
                        {index + 1}
                      </span>
                    ) : null}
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
            {props.desktop ? (
              <p className="text-xs text-muted-foreground">
                1–{Math.min(ask.options.length, 9) || 1} pick · Enter answer · Esc close
              </p>
            ) : ask.chatAsk !== undefined ? null : (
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
            )}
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
            <Button size="lg" className="h-12" disabled={busy || !answer} onClick={sendAnswer}>
              Send and next <ChevronRightIcon />
            </Button>
          </footer>
        </>
      )}
    </div>
  );
}
