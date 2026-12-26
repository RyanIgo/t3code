import { useNeeds } from "../needs/needsData";
import { meCards } from "./meList.logic";

/** Sketches waiting on his marks: Your turn lists them with the reviews (the needs read's review rows). */
export const sketchCount = (review: ReadonlyArray<{ readonly kind: string }> | undefined): number =>
  (review ?? []).filter((row) => row.kind !== "test").length;

/**
 * The one waiting number: what Your turn lists, its cards and its sketches. The Me tab, the
 * phone's Home badge, the home's heading and Your turn all say it.
 */
export const waitingTotal = (
  cards: ReadonlyArray<{ readonly count: number }>,
  sketches: number,
): number => cards.reduce((sum, card) => sum + card.count, 0) + sketches;

/** The waiting number, the same everywhere. */
export function useWaitingCount(): number {
  const needs = useNeeds();
  return waitingTotal(meCards(needs), sketchCount(needs.review));
}

/** The sketches the Test count adds, so its tile says what the Test chip says. */
export function useSketchesCounted(): number {
  return sketchCount(useNeeds().review);
}
