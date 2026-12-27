import type { WorkItem } from "../workItems/workItems";
import type { WaitingAsk } from "./waiting.logic";

/** The button an ask leads with: what it opens, in the ask's own words. */
export interface AskButton {
  readonly label: string;
  readonly url: string;
}

/** A page on the hub (a sketch, a sheet): its /a/<id> address. */
const HUB_PAGE = /https?:\/\/[^\s<>"')\]]+\/a\/[0-9a-f]{12}\b/;
/** An ask about a page to look at or mark, as agents word it. */
const ABOUT_A_PAGE = /\b(sketch(es)?|mock-?ups?|pages?|marks?|mark up)\b/i;

/**
 * The page an item's ask is about when the ask itself doesn't link it: the item's sketch waiting on
 * his marks, else the newest hub page any note on the item links to.
 */
export function itemPageLink(
  item: Pick<WorkItem, "id" | "comments">,
  sketches: ReadonlyArray<{
    readonly item: { readonly id: string };
    readonly kind: string;
    readonly link: string | null;
  }>,
): string | null {
  const sketch = sketches.find(
    (row) => row.kind !== "test" && row.item.id === item.id && row.link !== null,
  );
  if (sketch?.link) return sketch.link;
  for (const comment of item.comments.toReversed()) {
    const found = HUB_PAGE.exec(comment.text);
    if (found) return found[0];
  }
  return null;
}

/**
 * What an ask leads with so it is never just an answer box: the page it asks him to look at or
 * mark. A review has its own screen and a choice its own buttons, so neither gets one.
 */
export function askButton(ask: WaitingAsk, page: string | null): AskButton | null {
  if (ask.kind === "test") return null;
  const words = [ask.ask, ask.detail ?? "", ...ask.steps].join("\n");
  if (!ABOUT_A_PAGE.test(words)) return null;
  const own = ask.links.find((link) => HUB_PAGE.test(link.url))?.url ?? null;
  const url = own ?? page ?? ask.links[0]?.url ?? null;
  if (url === null) return null;
  return { label: HUB_PAGE.test(url) ? "Open the sketch" : "Open the page", url };
}

/** The same for a Needs you card: its own links and step addresses, nothing else to go on. */
export function entryButton(entry: {
  readonly text: string;
  readonly links?: ReadonlyArray<{ readonly url: string }> | undefined;
  readonly steps?: ReadonlyArray<{ readonly url?: string | undefined }> | undefined;
}): AskButton | null {
  if (!ABOUT_A_PAGE.test(entry.text)) return null;
  const urls = [
    ...(entry.links ?? []).map((link) => link.url),
    ...(entry.steps ?? []).flatMap((step) => (step.url ? [step.url] : [])),
    ...(HUB_PAGE.exec(entry.text) ?? []),
  ];
  const url = urls.find((candidate) => HUB_PAGE.test(candidate)) ?? urls[0];
  if (!url) return null;
  return { label: HUB_PAGE.test(url) ? "Open the sketch" : "Open the page", url };
}
