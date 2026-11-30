/**
 * Fleet fork: the Decide page, a planner's question on its own screen and address.
 * Left: your move, the card, then Sent and the planner working. Right: what it's about.
 */
import { useState } from "react";

import type { CardChatState } from "./boardCards.logic";
import { DecisionCard, LinkedThing, linkName, useDecisionActions } from "./DeskAgents";
import type { DeskItem } from "./desk.logic";
import { decidePageUrl } from "./deskChat.logic";
import type { DeskNotes, PlannerDecision } from "./deskNotes.logic";
import { useHubSheets } from "./deskSheets";
import { DeskHeading } from "./DeskParts";
import { SentState, StageBar } from "./DeskStage";
import { Button } from "../ui/button";

function isHubPage(url: string): boolean {
  try {
    const parsed = new URL(url, window.location.href);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith("/a/");
  } catch {
    return false;
  }
}

export function DecidePage(props: {
  readonly id: string;
  readonly decision: PlannerDecision | null;
  /** The chat that asked it; answers and comments go there. */
  readonly asker: CardChatState | null;
  readonly items: ReadonlyArray<DeskItem>;
  readonly chatsFor: (item: DeskItem) => ReadonlyArray<CardChatState>;
  readonly notes: DeskNotes;
  readonly nowMs: number;
  readonly onOpenChat: (chat: CardChatState) => void;
  readonly onBoard: () => void;
}) {
  const sheets = useHubSheets();
  const { decision, asker } = props;
  const actions = useDecisionActions(asker, decision?.app ?? "");
  const links = decision
    ? [...new Set([...(decision.itemUrl ? [decision.itemUrl] : []), ...decision.links])]
    : [];
  const [page, setPage] = useState<string | null>(() => links.find(isHubPage) ?? null);
  const more = asker
    ? [{ label: "Open the planner's chat", onClick: () => props.onOpenChat(asker) }]
    : [];
  const bar = (
    <StageBar
      stage="Decide"
      title={decision?.question ?? "Decision"}
      app={decision?.app ?? null}
      address={decidePageUrl(props.id)}
      more={more}
      onBoard={props.onBoard}
    />
  );
  if (!decision) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex items-center gap-2 border-b border-border py-2 ps-11 pe-3">
          {bar}
        </header>
        <p className="p-6 text-sm text-muted-foreground">
          This decision isn't on the Board any more: the planner withdrew or replaced it.
        </p>
      </div>
    );
  }
  const answered = decision.answer;
  const optionNumber = answered ? decision.options.indexOf(answered.choice) + 1 : 0;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex items-center gap-2 border-b border-border py-2 ps-11 pe-3">
        {bar}
      </header>
      <div className="flex min-h-0 flex-1 max-lg:flex-col">
        <div className="min-h-0 w-[min(36rem,45%)] shrink-0 overflow-y-auto border-e border-border scrollbar-gutter-both max-lg:w-full">
          <div className="mx-auto flex max-w-2xl flex-col gap-3 p-4">
            {answered ? (
              <>
                <section className="flex flex-col gap-1">
                  <DeskHeading>Nothing needed from you</DeskHeading>
                  <span className="text-sm">{decision.question}</span>
                  <span className="text-sm">
                    You picked{" "}
                    <b>
                      {optionNumber > 0 ? `${optionNumber} · ` : ""}
                      {answered.choice}
                    </b>
                    {answered.note ? ` · "${answered.note}"` : ""}
                  </span>
                </section>
                <SentState
                  at={answered.at}
                  what={`option ${optionNumber > 0 ? optionNumber : answered.choice}${answered.note ? " with your note" : ""}`}
                  who="Planner"
                  chat={asker}
                  onNext={props.onBoard}
                  {...(asker ? { onOpenResult: () => props.onOpenChat(asker) } : {})}
                />
              </>
            ) : (
              <>
                <section className="flex flex-col gap-0.5">
                  <DeskHeading>Required from you · 1 pick · about 2 min</DeskHeading>
                  <span className="text-sm">
                    Read the card, pick one numbered option, add steering if you want, then Send.
                  </span>
                </section>
                <DecisionCard
                  key={decision.id}
                  decision={decision}
                  items={props.items}
                  sheets={sheets}
                  chatsFor={props.chatsFor}
                  notes={props.notes}
                  nowMs={props.nowMs}
                  onOpenChat={props.onOpenChat}
                  onAnswer={actions.answer}
                  onTellMore={() => actions.tellMore(decision)}
                  onReply={actions.reply}
                  voiceEnvironmentId={asker?.environmentId ?? null}
                  hideLinks
                />
              </>
            )}
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-muted/30">
          {page ? (
            <>
              <div className="flex items-center gap-2 border-b border-border bg-background px-3 py-1.5 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">{linkName(page)}</span>
                <Button size="xs" variant="ghost" onClick={() => setPage(null)}>
                  All links
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  render={<a href={page} target="_blank" rel="noopener" />}
                >
                  Pop out ↗
                </Button>
              </div>
              {/* oxlint-disable-next-line react/iframe-missing-sandbox -- the hub sandboxes /a/ pages itself */}
              <iframe
                key={page}
                title="What this decision is about"
                src={page}
                className="min-h-0 w-full flex-1 bg-background"
              />
            </>
          ) : (
            <div className="flex min-h-0 flex-col gap-2 overflow-y-auto p-4">
              <DeskHeading>What this is about · {links.length}</DeskHeading>
              {links.length === 0 ? (
                <span className="text-sm text-muted-foreground">
                  The planner linked nothing to this card. Ask it with "Tell me more first".
                </span>
              ) : (
                <ol className="flex flex-col gap-1.5">
                  {links.map((url, index) => (
                    <li key={url} className="flex items-start gap-2">
                      <span className="w-5 shrink-0 pt-1 text-xs text-muted-foreground">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <LinkedThing
                          url={url}
                          items={props.items}
                          sheets={sheets}
                          chatsFor={props.chatsFor}
                          notes={props.notes}
                          nowMs={props.nowMs}
                          onOpenChat={props.onOpenChat}
                        />
                      </div>
                      {isHubPage(url) ? (
                        <Button size="xs" variant="outline" onClick={() => setPage(url)}>
                          Show here
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
