import { useState } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";

import { answerNeed } from "../needs/needsData";
import { failToast } from "../phoneNow/phoneParts";
import { changeWorkItems } from "../workItems/workItemsStore";
import { answerBody, type WaitingAsk } from "./waiting.logic";
import { WriteBox } from "./WriteBox";

type Writing = "fail" | "answer" | "ask" | null;

/**
 * Fleet fork: how Rigo answers one ask, the same on the ticket screen and a Work Item:
 * Pass or Fail with what was seen, one of the choices or his own words, put it off, or ask the
 * agent about it first. Each press records one thing on the card it answers.
 */
export function ResponseArea(props: {
  readonly ask: WaitingAsk;
  readonly threadId: string;
  /** Asks with no Work Item behind them go to the chat itself; undefined when it can't be reached. */
  readonly onMessage?: ((text: string, images: ReadonlyArray<string>) => Promise<void>) | undefined;
}) {
  const { ask, threadId } = props;
  const [writing, setWriting] = useState<Writing>(null);
  const [busy, setBusy] = useState(false);
  const item = ask.item && !ask.item.general ? ask.item : null;

  const record = async (body: Record<string, unknown>, done: string) => {
    await changeWorkItems(threadId, body);
    toastManager.add({ type: "success", title: done });
    setWriting(null);
  };
  const press = (change: () => Promise<unknown>) => {
    setBusy(true);
    void change()
      .catch(failToast)
      .finally(() => setBusy(false));
  };
  const result = (outcome: "pass" | "fail", text: string, images: ReadonlyArray<string>) =>
    record(
      { op: "result", item: item?.id, test: ask.card?.id, outcome, text, images },
      outcome === "pass" ? "Passed. The agent has it." : "Failed. Your note went to the agent.",
    );
  const answer = async (text: string) => {
    if (ask.need) {
      await answerNeed(ask.need, text);
      toastManager.add({ type: "success", title: "Answered" });
      setWriting(null);
    } else await record(answerBody(ask, text), "Answered. The agent has it.");
  };
  const askAgent = async (text: string, images: ReadonlyArray<string>) => {
    if (item)
      return record(
        {
          op: "comment",
          item: item.id,
          kind: images.length > 0 ? "shot" : "note",
          text,
          images,
          reply: "other",
        },
        "Sent to the agent",
      );
    if (!props.onMessage) throw new Error("This chat's machine isn't connected.");
    await props.onMessage(text, images);
    toastManager.add({ type: "success", title: "Sent to the agent" });
    setWriting(null);
  };

  if (writing === "fail")
    return (
      <WriteBox
        key="fail"
        autoFocus
        label="What you saw"
        placeholder="What did you see? A pasted screenshot helps."
        sendLabel="Send the fail"
        onCancel={() => setWriting(null)}
        onSend={(text, images) => result("fail", text, images)}
      />
    );
  if (writing === "answer")
    return (
      <WriteBox
        key="answer"
        autoFocus
        pictures={false}
        label="Your answer"
        placeholder="Your answer, in your own words"
        sendLabel="Send the answer"
        onCancel={() => setWriting(null)}
        onSend={answer}
      />
    );
  if (writing === "ask")
    return (
      <WriteBox
        key="ask"
        autoFocus
        label="Your question to the agent"
        placeholder="What do you want to know first? This stays open until you answer it."
        sendLabel="Ask the agent"
        onCancel={() => setWriting(null)}
        onSend={askAgent}
      />
    );

  const picked = ask.choices.find((choice) => choice.rec);
  const canAsk = item !== null || props.onMessage !== undefined;
  // A chat stopped on a prompt of its own is answered in the chat, never from here.
  const inChat = ask.need?.chatWaiting !== undefined;
  const answerable = !inChat && (ask.card !== null || ask.need !== null);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ask.kind === "test" ? (
        <>
          <Button size="sm" disabled={busy} onClick={() => press(() => result("pass", "", []))}>
            Pass
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setWriting("fail")}>
            Fail… (say what you saw)
          </Button>
        </>
      ) : answerable ? (
        <>
          {ask.choices.map((choice) => (
            <Button
              key={choice.label}
              size="sm-multiline"
              variant={choice === picked ? "default" : "outline"}
              className="max-w-full"
              disabled={busy}
              onClick={() => press(() => answer(choice.label))}
            >
              {choice.label}
            </Button>
          ))}
          {ask.choices.length === 0 && ask.kind === "note" ? (
            <Button size="sm" disabled={busy} onClick={() => press(() => answer("Got it"))}>
              Got it
            </Button>
          ) : null}
          <Button
            size="sm"
            variant={ask.choices.length > 0 || ask.kind === "note" ? "ghost" : "default"}
            disabled={busy}
            onClick={() => setWriting("answer")}
          >
            Answer in your own words…
          </Button>
        </>
      ) : null}
      <span className="flex-1" />
      {ask.kind === "question" && ask.card && !ask.skipped ? (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            press(() => record(answerBody(ask, "Skip / decide later"), "Put off. It stays open."))
          }
        >
          Skip / decide later
        </Button>
      ) : null}
      {canAsk ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setWriting("ask")}>
          Ask the agent
        </Button>
      ) : null}
    </div>
  );
}
