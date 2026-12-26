import { useNeeds } from "../needs/needsData";
import { useOneList } from "../needs/OneList";
import { LESSONS_FLAG } from "../itemView/Testing";
import { useReleaseFlag } from "../releaseFlags";
import { IPAD_FLAG } from "../touch/ipad";
import { meCards } from "./meList.logic";

/** Sketches waiting on his marks: Your turn lists them with the reviews (the needs read's review rows). */
export const sketchCount = (review: ReadonlyArray<{ readonly kind: string }> | undefined): number =>
  (review ?? []).filter((row) => row.kind !== "test").length;

/**
 * The one waiting number: what Your turn lists, its cards and (when it shows them) its
 * sketches. The Me tab, the phone's Home badge, the home's heading and Your turn all say it.
 */
export const waitingTotal = (
  cards: ReadonlyArray<{ readonly count: number }>,
  sketches: number,
  withSketches: boolean,
): number => cards.reduce((sum, card) => sum + card.count, 0) + (withSketches ? sketches : 0);

/** The waiting number, the same everywhere; before the iPad flag, the one list's own. */
export function useWaitingCount(): number {
  const ipad = useReleaseFlag(IPAD_FLAG);
  const lessons = useReleaseFlag(LESSONS_FLAG);
  const needs = useNeeds();
  const one = useOneList();
  if (!ipad) return one.total;
  return waitingTotal(meCards(needs), sketchCount(needs.review), lessons);
}

/** The sketches the Test count adds, so its tile says what the Test chip says. */
export function useSketchesCounted(): number {
  const ipad = useReleaseFlag(IPAD_FLAG);
  const lessons = useReleaseFlag(LESSONS_FLAG);
  const needs = useNeeds();
  return ipad && lessons ? sketchCount(needs.review) : 0;
}
