import type { CrewMember } from "../home/itemsHomeData";
import type { CharterSet, ChatArtifacts } from "../artifacts/chatArtifacts.logic";
import type { WorkItem } from "../workItems/workItems";

/**
 * Fleet fork: the one work screen's slots beyond the item itself: its milestone and
 * charter, the pages it and its charter point to, and who works on it. Pure; built from what the
 * hub already sends (the chat's artifacts and the home summary's crew).
 */

export interface ItemCharter {
  readonly charter: CharterSet;
  /** "M3", from the milestone row or the item's title; null when it names none. */
  readonly label: string | null;
  /** 1-based place among the charter's milestones; null when the charter doesn't list it. */
  readonly place: number | null;
}

/** The charter this item is a milestone of ("Charter: #n" in its details, or listed by number). */
export function charterOf(item: WorkItem, artifacts: ChatArtifacts): ItemCharter | null {
  const named = Number(/Charter: #(\d+)\b/.exec(item.details ?? "")?.[1]);
  const charter =
    artifacts.charters.find((entry) => entry.number === named) ??
    artifacts.charters.find((entry) => entry.milestones.some((m) => m.number === item.number));
  if (!charter || charter.number === item.number) return null;
  const index = charter.milestones.findIndex((m) => m.number === item.number);
  const label = charter.milestones[index]?.label ?? labelIn(item.title);
  return { charter, label, place: index >= 0 ? index + 1 : null };
}

const labelIn = (title: string | undefined, lettered = false): string | null =>
  (lettered ? /^(M\d+[a-z]?)\b/ : /^(M\d+)\b/).exec(title ?? "")?.[1] ?? null;

export type MilestoneRow = CharterSet["milestones"][number];

/**
 * The charter's milestones, each with its "M<n>" label: the plan's, else the one its Work Item's
 * title starts with (the hub leaves a plan row's label empty when the plan didn't write one).
 */
export function milestoneRows(
  found: ItemCharter,
  items: ReadonlyArray<Pick<WorkItem, "number" | "title">>,
  inOrder = false,
): ReadonlyArray<MilestoneRow> {
  const rows = found.charter.milestones.map((m) => {
    // inOrder: "M12a" counts as a label too, so lettered milestones sort and read alike.
    const label =
      m.label ??
      labelIn(m.title, inOrder) ??
      labelIn(items.find((i) => i.number === m.number)?.title, inOrder);
    return { ...m, label, title: m.title.replace(inOrder ? /^M\d+[a-z]?\s+/ : /^M\d+\s+/, "") };
  });
  return inOrder ? rows.toSorted(byMilestoneLabel) : rows;
}

/** M4, M5, M6 … M10, M12a, M12b; a row without a label keeps its place after them. */
function byMilestoneLabel(a: MilestoneRow, b: MilestoneRow): number {
  const key = (row: MilestoneRow) => /^M(\d+)([a-z]?)$/.exec(row.label ?? "");
  const ka = key(a);
  const kb = key(b);
  if (!ka || !kb) return Number(!ka) - Number(!kb);
  return Number(ka[1]) - Number(kb[1]) || ka[2]!.localeCompare(kb[2]!);
}

/** "M3 of 6", "M3", or "Milestone 3 of 6"; null with nothing to say. */
export function milestoneName(found: ItemCharter): string | null {
  const total = found.charter.milestones.length;
  if (found.label) return total > 0 ? `${found.label} of ${total}` : found.label;
  return found.place !== null ? `Milestone ${found.place} of ${total}` : null;
}

/** The closed slot's line: "M3 of 6 · M1 done · M2 in progress"; others' states, not its own. */
export function charterLine(
  found: ItemCharter | null,
  item: WorkItem,
  rows: ReadonlyArray<MilestoneRow> = found?.charter.milestones ?? [],
): string {
  if (!found) return "Not part of a charter";
  const others = rows
    .filter((m) => m.number !== item.number && m.state !== "planned")
    .map((m) => `${m.label ?? `#${m.number ?? "?"}`} ${stateWord(m.state)}`);
  return [milestoneName(found), ...others].filter(Boolean).slice(0, 4).join(" · ");
}

const STATE_WORDS: Record<string, string> = {
  done: "done",
  "at-your-test": "at your test",
  waiting: "waiting",
  "in-progress": "in progress",
  next: "next",
  planned: "planned",
};
export const stateWord = (state: string): string => STATE_WORDS[state] ?? state;

export interface SlotPage {
  readonly key: string;
  readonly href: string;
  readonly title: string;
  /** Its state in a word or two ("For review", "marked"); null with none. */
  readonly note: string | null;
  readonly tone: "ok" | "warn" | null;
}

const HUB_PAGE = /\/a\/([a-z0-9]{12})\b/;
const pageId = (link: string) => HUB_PAGE.exec(link)?.[1] ?? null;

/** Where a page opens first: a hub page (sketch, sheet, charter page) in the Work Item panel; a
 * Claude doc or any other site, which needs its own sign-in, in the browser panel. */
export const defaultPlace = (href: string): "panel" | "browser" =>
  href.startsWith("/a/") || pageId(href) !== null ? "panel" : "browser";

export interface SideGroup {
  readonly key: string;
  readonly heading: string;
  readonly pages: ReadonlyArray<SlotPage>;
}

/**
 * The Work Items side bar's Charter & artifacts slot: the open item's own pages. The chat's doc
 * button holds the charter, so its charter rows stay out. Empty: the slot doesn't show.
 */
export function sideArtifacts(
  artifacts: ChatArtifacts,
  items: ReadonlyArray<WorkItem>,
  active: WorkItem | null,
): ReadonlyArray<SideGroup> {
  if (!active || active.general) return [];
  const found = charterOf(active, artifacts);
  if (active.number === found?.charter.number) return [];
  const charterItem = found
    ? (items.find((entry) => entry.number === found.charter.number) ?? null)
    : null;
  const seen = new Set<string>();
  const pages = pagesOf(active, artifacts, found, charterItem).filter((page) => {
    const id = pageId(page.href) ?? page.href;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return pages.length > 0
    ? [{ key: `item:${active.number}`, heading: `#${active.number} ${active.title}`, pages }]
    : [];
}
const STATUS_WORDS: Record<string, string> = {
  draft: "Draft",
  "for-review": "For review",
  reviewed: "Reviewed",
  "in-progress": "In progress",
  done: "Done",
  replaced: "Replaced",
  dropped: "Dropped",
};
const toneOf = (status: string | null): SlotPage["tone"] =>
  status === "for-review" ? "warn" : status === "reviewed" || status === "done" ? "ok" : null;

/** A plain name for a link a Work Item carries. */
function linkTitle(link: string, onCharter: boolean, artifacts: ChatArtifacts): string {
  const id = pageId(link);
  const page = artifacts.artifacts.find((entry) => entry.id === id);
  if (page) return page.title;
  const charter = id ? artifacts.charters.find((entry) => entry.page === id) : undefined;
  if (charter) return `Charter: ${charter.title}`;
  if (/^https:\/\/claude\.ai\/artifact\//.test(link))
    return onCharter ? "Charter and plan doc" : "Doc";
  try {
    return new URL(link).hostname;
  } catch {
    return link;
  }
}

/**
 * What this item works from, each once: its own link and its charter's, its sketch and sheet
 * reviews ("Sketch round 2 · marked"), the charter's page, then any other page linking it.
 */
export function pagesOf(
  item: WorkItem,
  artifacts: ChatArtifacts,
  found: ItemCharter | null,
  charterItem: Pick<WorkItem, "link"> | null = null,
): ReadonlyArray<SlotPage> {
  const pages: SlotPage[] = [];
  const seen = new Set<string>();
  const add = (page: SlotPage) => {
    const id = pageId(page.href) ?? page.href;
    if (seen.has(id)) return;
    seen.add(id);
    pages.push(page);
  };
  const onCharter = found !== null || /CHARTER \(feature\)/.test(item.details ?? "");
  for (const link of [item.link, charterItem?.link]) {
    if (!link || !/^https?:\/\//.test(link)) continue;
    const page = artifacts.artifacts.find((entry) => entry.id === pageId(link));
    add({
      key: `link:${link}`,
      href: link,
      title: linkTitle(link, onCharter, artifacts),
      note: page?.status ? (STATUS_WORDS[page.status] ?? null) : null,
      tone: toneOf(page?.status ?? null),
    });
  }
  const reviews = item.comments.flatMap((comment) => (comment.review ? [comment.review] : []));
  for (const review of reviews.toReversed()) {
    const round = reviews.filter((entry) => entry.link === review.link).length;
    add({
      key: `review:${review.link}`,
      href: review.link,
      title: `${review.kind === "sheet" ? "Sheet" : "Sketch"} round ${round}`,
      note: review.marked ? "marked" : "to mark",
      tone: review.marked ? "ok" : "warn",
    });
  }
  if (found?.charter.page)
    add({
      key: `charter:${found.charter.page}`,
      href: `/a/${found.charter.page}`,
      title: `Charter: ${found.charter.title}`,
      note: STATUS_WORDS[found.charter.status] ?? null,
      tone: toneOf(found.charter.status),
    });
  const related = new Set([item.number, ...(found ? [found.charter.number] : [])]);
  for (const page of artifacts.artifacts.filter((entry) => entry.items.some((n) => related.has(n))))
    add({
      key: `page:${page.id}`,
      href: `/a/${page.id}`,
      title: page.title,
      note: page.status ? (STATUS_WORDS[page.status] ?? null) : null,
      tone: toneOf(page.status),
    });
  return pages;
}

/** "Charter and plan doc · Sketch round 1 · 1 to mark"; "None yet" with none. */
export function pagesLine(pages: ReadonlyArray<SlotPage>): string {
  if (pages.length === 0) return "None yet";
  const waiting = pages.filter((page) => page.tone === "warn").length;
  const names = pages.map((page) => page.title.split(":")[0]?.trim() || page.title).slice(0, 3);
  return [...names, waiting > 0 ? `${waiting} waiting on you` : null].filter(Boolean).join(" · ");
}

/**
 * An ask's background without the hub's "Where it sits: … › #n …" line when it names this item:
 * the item screen's header already says it.
 */
export function withoutOwnPlace(lines: ReadonlyArray<string>, item: Pick<WorkItem, "number">) {
  const own = new RegExp(`(?:: |› )#${item.number}\\b`);
  return lines.filter((line) => !(line.startsWith("Where it sits:") && own.test(line)));
}

/** The chat's crew, this item's helpers first. */
export function crewOf(item: WorkItem, crew: ReadonlyArray<CrewMember>): ReadonlyArray<CrewMember> {
  return crew.toSorted((a, b) => Number(b.item === item.number) - Number(a.item === item.number));
}

/** "Dev platform · 1 helper working" for the closed slot. */
export function crewSummary(
  chat: string | null,
  item: WorkItem,
  crew: ReadonlyArray<CrewMember>,
): string {
  const mine = crew.filter((member) => member.item === item.number);
  const working = mine.filter((member) => member.state === "working").length;
  const waiting = mine.filter((member) => member.state === "waiting").length;
  const helpers =
    working > 0
      ? `${working} helper${working === 1 ? "" : "s"} working`
      : waiting > 0
        ? `${waiting} helper${waiting === 1 ? "" : "s"} waiting`
        : mine.length > 0
          ? `${mine.length} helper${mine.length === 1 ? "" : "s"}`
          : "no helper on it";
  return [chat, helpers].filter(Boolean).join(" · ");
}

/** the helper working on this item right now, for the header's one line; else null. */
export function workingHelper(item: WorkItem, crew: ReadonlyArray<CrewMember>): CrewMember | null {
  return crew.find((member) => member.item === item.number && member.state === "working") ?? null;
}
