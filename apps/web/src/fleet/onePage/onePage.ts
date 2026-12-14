import type { ReviewView } from "../../components/review/reviewWindow";

/**
 * Fleet fork: one Work Items page. A chat's own address shows its Work Items list on the
 * left, a middle column that toggles Work Item ⇄ Chat, and the right panel at one shared width,
 * so the middle keeps its width in both. A repo's Work Item link lands here. The rules are pure
 * so they can be tested.
 */

/** The release flag the page sits behind. */
export const ONE_PAGE_FLAG = "25aed9e1b8e2";

/** The right panel's width on the one page: one for every chat and both toggle states. */
export const ONE_PAGE_PANEL_WIDTH_KEY = "t3code:one-page-panel-width";

/**
 * What the middle column shows. A chat with no Work Items opens as just the chat, unless an
 * address asked for its items or Work Items was picked on this chat; otherwise the last pick.
 */
export function onePageView(input: {
  readonly stored: ReviewView;
  readonly loaded: boolean;
  readonly empty: boolean;
  /** Work Items was picked on this chat, or its address names an item or panel. */
  readonly asked: boolean;
}): ReviewView {
  if (input.loaded && input.empty && !input.asked) return "chat";
  return input.stored;
}

/** Whether the Work Items list stands beside the middle column: once the chat has any. */
export const onePageListShown = (input: {
  readonly view: ReviewView;
  readonly loaded: boolean;
  readonly empty: boolean;
}): boolean => input.view === "items" || !(input.loaded && input.empty);
