import { useNeeds } from "../needs/needsData";
import type { WaitingChat } from "../phoneNeeds/phoneNeedsData";
import type { UrgentRow } from "../phoneNow/phoneNowData";
import { useMeFilter } from "./meFilter";
import { meCards, meView, openCards } from "./meList.logic";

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
  return { cards, view: meView(cards, open, filter), open };
}
