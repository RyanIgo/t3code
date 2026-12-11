import { DEPLOYS_ID } from "./DeploysView";
import { AGENT_ASKS_ID, FOLDED_GROUPS, groupItems, type WorkItem } from "./workItems";

/**
 * What an address asks the Work Items to open: an item (`?item=N`; 0 is Agent asks) or a panel
 * (`?panel=deploys|create`), and which visit it is, so opening the same address again re-opens
 * it after another item was picked.
 */
export interface ItemVisit {
  readonly item: number | null;
  readonly panel: "deploys" | "create" | null;
  /** The navigation that brought the address (the router's history key), or null with no ask. */
  readonly key: string | null;
}

export function itemVisitOf(searchStr: string, navigationKey: string | null): ItemVisit {
  const params = new URLSearchParams(searchStr);
  const raw = params.get("item");
  const value = raw === null || raw.trim() === "" ? Number.NaN : Number(raw);
  const item = Number.isInteger(value) && value >= 0 ? value : null;
  const rawPanel = params.get("panel");
  const panel = rawPanel === "deploys" || rawPanel === "create" ? rawPanel : null;
  return { item, panel, key: item !== null || panel !== null ? navigationKey : null };
}

/** The row an address selects before anything is picked: Agent asks, Deploys, or none. */
function visitSelection(visit: ItemVisit): string | null {
  if (visit.item === 0) return AGENT_ASKS_ID;
  if (visit.item === null && visit.panel === "deploys") return DEPLOYS_ID;
  return null;
}

/** A pick holds for the visit it was made on; a new visit (a link opened again) starts over. */
export interface ItemPickState {
  readonly visit: string;
  readonly id: string | null;
}

export const visitId = (visit: ItemVisit): string =>
  `${visit.item ?? ""}|${visit.panel ?? ""}|${visit.key ?? ""}`;

/** visitId read back (the router selects a string, so the visit stays stable between renders). */
export function parseVisitId(id: string): ItemVisit {
  const [item = "", panel = "", ...key] = id.split("|");
  return {
    item: item === "" ? null : Number(item),
    panel: panel === "deploys" || panel === "create" ? panel : null,
    key: key.length === 0 || key.join("|") === "" ? null : key.join("|"),
  };
}

export function selectedFor(pick: ItemPickState | null, visit: ItemVisit): string | null {
  return pick !== null && pick.visit === visitId(visit) ? pick.id : visitSelection(visit);
}

/**
 * The item the card shows. A picked row wins; then the item the address names, which waits for
 * the list to load rather than showing another one first, and never stands in another item when
 * the list hasn't got it; then the top of the list.
 */
export function shownItem(input: {
  readonly items: ReadonlyArray<WorkItem>;
  readonly loaded: boolean;
  readonly selected: string | null;
  readonly linked: number | null;
}): WorkItem | null {
  const picked = input.items.find((item) => item.id === input.selected);
  if (picked) return picked;
  if (input.selected === null && input.linked !== null)
    return input.items.find((item) => item.number === input.linked) ?? null;
  return (
    groupItems(input.items).find((group) => !FOLDED_GROUPS.has(group.id) && group.items.length > 0)
      ?.items[0] ?? null
  );
}

/** The item number the address asked for that this chat's loaded list hasn't got, or null. */
export function missingLinked(input: {
  readonly items: ReadonlyArray<WorkItem>;
  readonly loaded: boolean;
  readonly selected: string | null;
  readonly linked: number | null;
}): number | null {
  if (!input.loaded || input.selected !== null || input.linked === null || input.linked === 0)
    return null;
  return input.items.some((item) => item.number === input.linked) ? null : input.linked;
}
