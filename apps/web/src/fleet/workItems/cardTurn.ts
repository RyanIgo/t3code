import { createContext } from "react";

/**
 * Which of an item's open cards is on screen, when the page around the card follows it (the repo's
 * Work Items page shows that card's preview); null where the card keeps its own place.
 */
export const CardTurnContext = createContext<{
  readonly turn: number;
  readonly onTurn: (turn: number) => void;
} | null>(null);
