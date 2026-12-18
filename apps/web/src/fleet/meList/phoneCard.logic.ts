/** What a phone card keeps behind its ⋯, in this order; the chat link stays on the card. */
export type PhoneCardAction = "item" | "ticket" | "skip" | "later" | "settled" | "details";

export const PHONE_CARD_ACTION_LABEL: Record<Exclude<PhoneCardAction, "later">, string> = {
  item: "Open item",
  ticket: "Open ticket",
  skip: "Skip for now",
  settled: "Already answered",
  details: "Details",
};

export function phoneCardActions(card: {
  readonly item: boolean;
  readonly ticket: boolean;
  readonly skip: boolean;
  readonly later: boolean;
  readonly settled: boolean;
  readonly details: boolean;
}): PhoneCardAction[] {
  const order: PhoneCardAction[] = ["item", "ticket", "skip", "later", "settled", "details"];
  return order.filter((action) => card[action]);
}
