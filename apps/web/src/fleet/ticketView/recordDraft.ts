import { answerNeed } from "../needs/needsData";
import { changeWorkItems } from "../workItems/workItemsStore";
import { answerBody, answerText, type Draft, FAIL, type WaitingAsk } from "./waiting.logic";

/** Fleet fork: records what Rigo drafted for one ask, leaving the item's other asks open. */
export async function recordDraft(threadId: string, ask: WaitingAsk, draft: Draft): Promise<void> {
  const { card, item, need } = ask;
  const { text, images } = draft;
  if (need) await answerNeed(need, answerText(draft));
  else if (card?.kind === "test")
    await changeWorkItems(threadId, {
      op: "result",
      item: item?.id,
      test: card.id,
      outcome: draft.choice === FAIL ? "fail" : "pass",
      text: text.trim(),
      images,
      keepRaised: true,
    });
  else if (card)
    await changeWorkItems(threadId, { ...answerBody(ask, answerText(draft)), keepRaised: true });
  else
    await changeWorkItems(threadId, {
      op: "comment",
      item: item?.id,
      kind: images.length > 0 ? "shot" : "note",
      text: answerText(draft),
      images,
      reply: "answer",
    });
}
