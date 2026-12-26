import { useNeeds } from "../needs/needsData";
import type { WaitingChat } from "../phoneNeeds/phoneNeedsData";
import type { UrgentRow } from "../phoneNow/phoneNowData";
import { useMeFilter } from "./meFilter";
import { matches, meCards, meView, openCards } from "./meList.logic";
import { yourTurn } from "./yourTurn.logic";

/** Chats their own machine says wait on a pop-up (an approval or a question). */
const waitingChats = (rows: ReadonlyArray<UrgentRow>): ReadonlyArray<WaitingChat> =>
  rows.flatMap((row) => {
    if (row.kind !== "chat") return [];
    const { kind: _kind, ...chat } = row;
    return [chat];
  });

/** The Me list as filtered, from the one Needs you read and what each machine says is waiting. */
export function useMeView(rows: ReadonlyArray<UrgentRow>) {
  const list = useNeeds();
  const filter = useMeFilter();
  // Only the hub's read and the filter feed the counted cards, so a chat's own ticks leave them be.
  const cards = meCards(list);
  const waiting = waitingChats(rows);
  const open = openCards(list.hotfixes ?? [], waiting, cards);
  const view = meView(cards, open, filter);
  // items stuck with an agent, in the chat picked (the list only filters by chat).
  const stuck = (list.stuck ?? []).filter(
    (row) => view.filter.chat === null || row.threadId === view.filter.chat,
  );
  // Your turn: the counted cards in the filter, and the sketches in its chat (they are reviews).
  const inChat = (list.review ?? []).filter(
    (row) => view.filter.chat === null || row.threadId === view.filter.chat,
  );
  const sketches = inChat.filter(() => view.filter.word === null || view.filter.word === "test");
  const turn = yourTurn(
    cards.filter((card) => matches(card, view.filter)),
    sketches,
  );
  // The sketches in the chat picked, counted on the All and Test chips with the cards.
  const sketchesInChat = inChat.filter((row) => row.kind !== "test").length;
  return { cards, view, open, stuck, turn, sketchesInChat };
}
