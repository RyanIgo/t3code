import {
  groupItems,
  timeAgo,
  waitingToDeploy,
  type ItemMove,
  type ItemsMeta,
  type LiveRuns,
  type WorkItem,
} from "./workItems";

/**
 * What an item in the agent's lane really is right now: its pill text and colour, the group it
 * belongs in, and the line under its title.
 */
export interface LiveTag {
  readonly label: "Agent working" | "Agent idle" | "Waiting on you" | "Passed" | "Live";
  readonly move: ItemMove;
  readonly group: "you" | "agent" | "done";
  readonly detail: string;
}

const NONE_WAITING: ReadonlySet<number> = new Set();

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * An agent-lane item's tag, or null to keep its pill. Without `runs` (older hub) nothing says idle
 * or working. `waiting`: items with a Me entry the hub's summary misses (asked in the chat itself).
 */
export function liveTag(
  item: WorkItem,
  runs: LiveRuns | null,
  now: Date,
  waiting: ReadonlySet<number> = NONE_WAITING,
): LiveTag | null {
  if (item.stashed || item.general || item.summary.needsYou) return null;
  if (item.status !== "agent" && item.status !== "test") return null;
  if (waiting.has(item.number))
    return { label: "Waiting on you", move: "you", group: "you", detail: "a question for you" };
  if (item.status === "test" && (item.passed || item.deployedAt !== null))
    return item.deployedAt !== null
      ? {
          label: "Live",
          move: "done",
          group: "done",
          detail: `live ${timeAgo(item.deployedAt, now)}`,
        }
      : { label: "Passed", move: "done", group: "done", detail: "passed, not released yet" };
  const reviews = item.reviews ?? 0;
  if (reviews > 0)
    return {
      label: "Waiting on you",
      move: "you",
      group: "you",
      detail: reviews === 1 ? "a page to mark" : `${plural(reviews, "page")} to mark`,
    };
  if (runs === null) return null;
  // A merged item's helper is done with it; one still running is on other work (helpers are shared).
  const merged = item.progress?.stage === "merged";
  const helpers = (merged ? [] : (item.helperThreads ?? [])).flatMap((id) => {
    const run = runs.threads[id];
    return run ? [run] : [];
  });
  if (helpers.some((run) => run.run === "waiting"))
    return {
      label: "Waiting on you",
      move: "you",
      group: "you",
      detail: "its helper is waiting for you in its chat",
    };
  if (helpers.some((run) => run.run === "working"))
    return {
      label: "Agent working",
      move: "agent",
      group: "agent",
      detail: "a helper is on it now",
    };
  const own = (item.helperThreads ?? []).length === 0;
  if (own && runs.chat?.run === "working" && !merged)
    return {
      label: "Agent working",
      move: "agent",
      group: "agent",
      detail: "the chat is on it now",
    };
  const last = [item.progress?.at, ...helpers.map((run) => run.at), item.updatedAt]
    .filter((at): at is string => typeof at === "string" && at !== "")
    .reduce((max, at) => (at > max ? at : max), "");
  const noCard =
    merged && (item.progress?.at ?? "") > (item.handedBackAt ?? "")
      ? "merged, no test card yet · "
      : "";
  return {
    label: "Agent idle",
    move: "agent",
    group: "agent",
    detail: last ? `${noCard}last update ${timeAgo(last, now)}` : `${noCard}nothing running`,
  };
}

/** the flag that makes every screen show an item's status by the one rule. */
export const ONE_STATUS_FLAG = "38a264c971a0";

/**
 * what an item's status pill shows, the one rule for the card, the list and the phone: the
 * hub's whose-move (it counts open checks, questions, raised blocks and marks to give as Rigo's),
 * refined for the agent's lane by what is really running (liveTag). null keeps the plain pill.
 */
export function shownStatus(
  tag: LiveTag | null | undefined,
): { readonly label: string; readonly move: ItemMove } | null {
  return tag ? { label: tag.label, move: tag.move } : null;
}

/** Each item's tag by id (items keeping their usual pill are left out). */
export function liveTags(
  items: ReadonlyArray<WorkItem>,
  runs: LiveRuns | null,
  now: Date,
  waiting?: ReadonlySet<number>,
): ReadonlyMap<string, LiveTag> {
  const tags = new Map<string, LiveTag>();
  for (const item of items) {
    const tag = liveTag(item, runs, now, waiting);
    if (tag) tags.set(item.id, tag);
  }
  return tags;
}

type BaseGroup = ReturnType<typeof groupItems>[number];
export interface ItemGroup {
  readonly id: BaseGroup["id"];
  readonly label: string;
  readonly items: ReadonlyArray<WorkItem>;
}

/**
 * groupItems with the agent's lane sorted by what is really happening: Rigo's items join Needs
 * you, passed and live ones join Done (folded), and the rest stay as "With the agent", the ones
 * running first. Pinned items stay pinned.
 */
export function liveGroups(
  items: ReadonlyArray<WorkItem>,
  tags: ReadonlyMap<string, LiveTag>,
): ReadonlyArray<ItemGroup> {
  const groups = groupItems(items);
  const lane = groups.find((group) => group.id === "agent")?.items ?? [];
  const to = (group: LiveTag["group"]) => lane.filter((item) => tags.get(item.id)?.group === group);
  const working = (item: WorkItem) => Number(tags.get(item.id)?.label === "Agent working");
  const stay = lane
    .filter((item) => (tags.get(item.id)?.group ?? "agent") === "agent")
    .toSorted((a, b) => working(b) - working(a));
  return groups.map((group): ItemGroup => {
    if (group.id === "you") return { ...group, items: [...group.items, ...to("you")] };
    if (group.id === "done") return { ...group, items: [...to("done"), ...group.items] };
    if (group.id === "agent") return { ...group, label: "With the agent", items: stay };
    return group;
  });
}

/**
 * The calm line when nothing is Rigo's: how many items an agent is working on now and how many sit
 * idle; null when something is Rigo's, or the list is empty.
 */
export function nothingForYouLive(
  items: ReadonlyArray<WorkItem>,
  tags: ReadonlyMap<string, LiveTag>,
): string | null {
  const active = items.filter((item) => !item.stashed);
  if (active.length === 0) return null;
  if (active.some((item) => item.summary.needsYou || tags.get(item.id)?.group === "you"))
    return null;
  const count = (label: LiveTag["label"]) =>
    active.filter((item) => tags.get(item.id)?.label === label).length;
  const working = count("Agent working");
  const idle = count("Agent idle");
  const parts = [
    working > 0 ? `${plural(working, "item")} being worked on` : null,
    idle > 0 ? `${idle} idle` : null,
  ].filter(Boolean);
  return parts.length === 0
    ? "Nothing for you right now"
    : `Nothing for you right now: ${parts.join(", ")}`;
}

/**
 * What the Deploys card counts as ready: the passed items no release carried, as the hub says
 * (an old Done with nothing tested, or one already live, isn't ready). An older hub doesn't say,
 * so every Done item not deployed counts, as before.
 */
export function readyToRelease(
  items: ReadonlyArray<WorkItem>,
  meta: Pick<ItemsMeta, "releaseReady">,
): ReadonlyArray<WorkItem> {
  const ready = meta.releaseReady;
  if (ready === null || ready === undefined) return waitingToDeploy(items);
  const numbers = new Set(ready);
  return items.filter((item) => numbers.has(item.number) && !item.stashed);
}

/**
 * A chat's "to release" count: the hub's passed-and-not-live count (the rule the Deploys card
 * uses); from an older hub, every undeployed Done item.
 */
export function releaseCount(counts: {
  readonly toDeploy: number;
  readonly ready?: number | undefined;
}): number {
  return counts.ready ?? counts.toDeploy;
}
