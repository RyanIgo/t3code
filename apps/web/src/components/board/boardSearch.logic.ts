import type { DeskTarget } from "./deskChat.logic";

/** The stage screens, each at its own address on /board. */
export type BoardStage = "decide" | "merge" | "test" | "do";

/** /board's address: which tab, or which stage screen (Back and refresh keep it). */
export interface BoardSearch {
  readonly tab?: string | undefined;
  readonly stage?: BoardStage | undefined;
  /** Decide: the decision's id. Test: the sheet's id. */
  readonly id?: string | undefined;
  /** Merge: the pull request's URL. */
  readonly url?: string | undefined;
  /** Do: the planner's thread id and the to-do's text. */
  readonly planner?: string | undefined;
  readonly todo?: string | undefined;
}

const EMPTY: BoardSearch = {
  tab: undefined,
  stage: undefined,
  id: undefined,
  url: undefined,
  planner: undefined,
  todo: undefined,
};

/** The stage keys cleared, for going back to a tab. */
export const EMPTY_STAGE = {
  stage: undefined,
  id: undefined,
  url: undefined,
  planner: undefined,
  todo: undefined,
} as const;

const text = (value: unknown, pattern: RegExp, max: number): string | undefined => {
  const raw = typeof value === "number" ? String(value) : value;
  return typeof raw === "string" && pattern.test(raw) ? raw.slice(0, max) : undefined;
};

const PR_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

// Every key is an own key, even when undefined: the router lays these over the parent route's
// unvalidated search, where a key left out would keep its raw value.
export function boardSearchFromUrl(raw: Record<string, unknown>): BoardSearch {
  const tab = text(raw.tab, /^[a-z]{2,12}$/, 12);
  const stage = raw.stage;
  if (stage === "decide" || stage === "test") {
    const id = text(raw.id, /^[\w-]{3,80}$/, 80);
    if (id) return { ...EMPTY, tab, stage, id };
  }
  if (stage === "merge") {
    const url = text(raw.url, PR_URL, 300);
    if (url) return { ...EMPTY, tab, stage, url };
  }
  if (stage === "do") {
    const planner = text(raw.planner, /^[\w:%.-]{6,200}$/, 200);
    const todo = text(raw.todo, /\S/, 300);
    if (planner && todo) return { ...EMPTY, tab, stage, planner, todo };
  }
  return { ...EMPTY, tab };
}

/** Only the keys that are set, for building an address. */
function boardSearchParams(search: Partial<BoardSearch>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(search).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

/** A stage screen's full address, for Open ↗ links and the bar. */
export function boardHref(search: Partial<BoardSearch>): string {
  return `${window.location.origin}/board?${new URLSearchParams(boardSearchParams(search)).toString()}`;
}

/** An old `#desk=…` stage link, as the address it now lives at. */
export function stageOfTarget(target: DeskTarget | null): Partial<BoardSearch> | null {
  if (!target) return null;
  if (target.kind === "test") return { stage: "test", id: target.sheet };
  if (target.kind === "decide") return { stage: "decide", id: target.id };
  if (target.kind === "merge") return { stage: "merge", url: target.url };
  if (target.kind === "do") return { stage: "do", planner: target.planner, todo: target.todo };
  return null;
}
