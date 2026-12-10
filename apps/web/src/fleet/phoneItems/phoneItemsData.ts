import type { ItemComment, WorkItem } from "../workItems/workItems";
import { testOutcomes } from "../workItems/workItems";

/**
 * Fleet fork (#8): a chat's Work Items on the phone. Which checks can be done from the phone, and
 * the list a check card shows.
 */

/** Words in a check that say it needs a computer: a dev build, a desktop app, a terminal. */
const COMPUTER_WORDS =
  /\b(excel|xlsx|review window|dev build|localhost|terminal|command line|desktop|monitor|resize the window|second screen|keyboard shortcut|alt\+|ctrl\+|cmd\+|drag (?:and|&) drop|right[- ]click|hover|bluebeam|revu|download(?:ed)? (?:the )?file)\b/i;

/** Where a check can be done: what the agent said, else a guess from its words. */
export function checkWhere(
  test: Pick<ItemComment, "where" | "text" | "pass">,
): "phone" | "computer" {
  if (test.where) return test.where;
  return COMPUTER_WORDS.test(`${test.text} ${test.pass ?? ""}`) ? "computer" : "phone";
}

export interface PhoneCheck {
  readonly test: ItemComment;
  readonly outcome: "pass" | "fail" | null;
  readonly where: "phone" | "computer";
}

/** An item's live checks (withdrawn ones left out), untested first, phone ones before computer. */
export function itemChecks(item: WorkItem): ReadonlyArray<PhoneCheck> {
  const outcomes = testOutcomes(item);
  const rank = (check: PhoneCheck) =>
    (check.outcome === null ? 0 : 2) + (check.where === "phone" ? 0 : 1);
  return item.comments
    .filter((comment) => comment.kind === "test" && outcomes.has(comment.id))
    .map((test) => ({ test, outcome: outcomes.get(test.id) ?? null, where: checkWhere(test) }))
    .toSorted((a, b) => rank(a) - rank(b));
}

/** "2 checks to test", "1 question", "Agent on it": the list row's one-line state. */
export function rowLine(item: WorkItem): string {
  const parts: string[] = [];
  if (item.block) parts.push(`Raised: ${item.block.text}`);
  if (item.summary.toTest > 0)
    parts.push(`${item.summary.toTest} check${item.summary.toTest === 1 ? "" : "s"} to test`);
  if (item.summary.questions > 0)
    parts.push(`${item.summary.questions} question${item.summary.questions === 1 ? "" : "s"}`);
  if (item.summary.hold) parts.push(item.summary.hold);
  if (parts.length === 0 && item.progress) parts.push(item.progress.text);
  return parts.join(" · ");
}

export type MovePlace = "phone" | "computer" | "both";

/**
 * #50: the list row's "your move": what Rigo does next on this item and where he does it (phone,
 * computer, or both when its open checks are split). `null` text when the move isn't his.
 */
export function rowMove(item: WorkItem): {
  readonly text: string | null;
  readonly where: MovePlace | null;
} {
  const open = itemChecks(item).filter((check) => check.outcome === null);
  const phone = open.some((check) => check.where === "phone");
  const computer = open.some((check) => check.where === "computer");
  const next = item.forYou.stale ? null : item.forYou.next;
  const text = item.summary.needsYou ? (next ?? (rowLine(item) || null)) : rowLine(item) || null;
  if (phone || computer)
    return { text, where: phone && computer ? "both" : phone ? "phone" : "computer" };
  if (!item.summary.needsYou || !text) return { text, where: null };
  return { text, where: checkWhere({ where: null, text, pass: null }) };
}

/**
 * #94: the item the phone's page shows. One the person tapped wins; until they tap, a link's
 * &item=<number> opens that item (once the items have loaded). null shows the list.
 */
export function phoneOpenItem(
  items: ReadonlyArray<WorkItem>,
  tappedId: string | null,
  linked: number | null,
): WorkItem | null {
  if (tappedId !== null) return items.find((item) => item.id === tappedId) ?? null;
  if (linked === null) return null;
  return items.find((item) => item.number === linked) ?? null;
}
