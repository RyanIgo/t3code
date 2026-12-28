import type { CrewMember } from "../home/itemsHomeData";
import type { ArtifactPage, CharterSet, ChatArtifacts } from "../artifacts/chatArtifacts.logic";
import type { WorkItem } from "../workItems/workItems";

/**
 * Fleet fork: the one work screen's slots beyond the item itself: its milestone and
 * charter, the pages it and its charter point to, and who works on it. Pure; built from what the
 * hub already sends (the chat's artifacts and the home summary's crew).
 */

/** The flag the one work screen ships behind. */
export const WORK_SCREEN_FLAG = "7ea6366161f3";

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
  const label = charter.milestones[index]?.label ?? /^(M\d+)\b/.exec(item.title)?.[1] ?? null;
  return { charter, label, place: index >= 0 ? index + 1 : null };
}

/** "M3 of 6", "M3", or "Milestone 3 of 6"; null with nothing to say. */
export function milestoneName(found: ItemCharter): string | null {
  const total = found.charter.milestones.length;
  if (found.label) return total > 0 ? `${found.label} of ${total}` : found.label;
  return found.place !== null ? `Milestone ${found.place} of ${total}` : null;
}

/** The closed slot's line: "M3 of 6 · M1 done · M2 in progress"; others' states, not its own. */
export function charterLine(found: ItemCharter | null, item: WorkItem): string {
  if (!found) return "Not part of a charter";
  const others = found.charter.milestones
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
  readonly id: string;
  readonly title: string;
  readonly status: ArtifactPage["status"];
}

/** The pages this item works from: its charter's own page first, then any page linking it. */
export function pagesOf(item: WorkItem, artifacts: ChatArtifacts, found: ItemCharter | null) {
  const charterPage = found?.charter.page
    ? [
        {
          id: found.charter.page,
          title: `Charter: ${found.charter.title}`,
          status: found.charter.status,
        },
      ]
    : [];
  const related = new Set([item.number, ...(found ? [found.charter.number] : [])]);
  const linked = artifacts.artifacts
    .filter((page) => page.items.some((n) => related.has(n)) && page.id !== found?.charter.page)
    .map((page) => ({ id: page.id, title: page.title, status: page.status }));
  return [...charterPage, ...linked] satisfies ReadonlyArray<SlotPage>;
}

/** "Charter · Plan: … · 1 for review"; "None yet" with none. */
export function pagesLine(pages: ReadonlyArray<SlotPage>): string {
  if (pages.length === 0) return "None yet";
  const review = pages.filter((page) => page.status === "for-review").length;
  const names = pages.map((page) => page.title.split(":")[0]?.trim() || page.title).slice(0, 3);
  return [...names, review > 0 ? `${review} for review` : null].filter(Boolean).join(" · ");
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
