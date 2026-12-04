import type { FlagStage } from "../releaseFlags";

/**
 * Fleet fork: Work Items, a chat's structured bugs, fixes and features, each with its own
 * comment thread (stored on the hub, fleet/hub/workItems.mjs). Pure parsing and helpers here.
 */
export const ITEM_TYPES = [
  { id: "bug", label: "Bug" },
  { id: "fix", label: "Fix" },
  { id: "feature", label: "Feature" },
] as const;
export type ItemType = (typeof ITEM_TYPES)[number]["id"];

export const ITEM_STEPS = [
  { id: "added", label: "Added" },
  { id: "sorted", label: "Sorted" },
  { id: "agent", label: "Agent" },
  { id: "test", label: "Test" },
  { id: "done", label: "Done" },
] as const;
export type ItemStatus = (typeof ITEM_STEPS)[number]["id"];

export type CommentKind =
  | "note"
  | "shot"
  | "voice"
  | "test"
  | "question"
  | "interpretation"
  | "result";

export interface ItemComment {
  readonly id: string;
  readonly kind: CommentKind;
  readonly by: string;
  readonly at: string;
  readonly text: string;
  readonly images: ReadonlyArray<string>;
  /** test: what passing looks like */
  readonly pass: string | null;
  /** question: the choices, and the answer once given */
  readonly options: ReadonlyArray<string>;
  readonly answer: { readonly text: string; readonly by: string } | null;
  /** result: which test, and how it went */
  readonly testId: string | null;
  readonly outcome: "pass" | "fail" | null;
}

export interface ItemSummary {
  readonly tests: number;
  readonly toTest: number;
  readonly failed: number;
  readonly questions: number;
  readonly needsYou: boolean;
}

export interface ItemFlag {
  /** The release flag in release-flags.json this work ships behind. */
  readonly name: string | null;
  /** The stage Rigo approved; the code catches up with the next deploy. */
  readonly approved: FlagStage;
}

export interface WorkItem {
  readonly id: string;
  readonly number: number;
  readonly type: ItemType;
  readonly title: string;
  readonly details: string | null;
  readonly area: string | null;
  readonly link: string | null;
  readonly right: string | null;
  readonly images: ReadonlyArray<string>;
  readonly urgent: boolean;
  readonly pinned: boolean;
  readonly stashed: boolean;
  readonly flag: ItemFlag | null;
  /** Rigo's switch: build this behind its release flag, or ship it to the dev branch as is. */
  readonly flagged: boolean;
  /** Rigo's changes the agent hasn't read yet, oldest first ("failed: …", "note: …"). */
  readonly unread: ReadonlyArray<string>;
  readonly status: ItemStatus;
  readonly updatedAt: string;
  readonly comments: ReadonlyArray<ItemComment>;
  readonly summary: ItemSummary;
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const strOrNull = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const strings = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
const num = (value: unknown): number => (typeof value === "number" ? value : 0);
const oneOf = <T extends string>(value: unknown, allowed: ReadonlyArray<T>, fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

const KINDS: ReadonlyArray<CommentKind> = [
  "note",
  "shot",
  "voice",
  "test",
  "question",
  "interpretation",
  "result",
];

function parseComment(raw: unknown): ItemComment | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry.id !== "string") return null;
  const answer = entry.answer as Record<string, unknown> | null | undefined;
  return {
    id: entry.id,
    kind: oneOf(entry.kind, KINDS, "note"),
    by: str(entry.by),
    at: str(entry.at),
    text: str(entry.text),
    images: strings(entry.images),
    pass: strOrNull(entry.pass),
    options: strings(entry.options),
    answer:
      answer && typeof answer.text === "string" ? { text: answer.text, by: str(answer.by) } : null,
    testId: strOrNull(entry.testId),
    outcome: entry.outcome === "pass" || entry.outcome === "fail" ? entry.outcome : null,
  };
}

function parseFlag(raw: unknown): ItemFlag | null {
  const entry = raw as Record<string, unknown> | null;
  if (!entry || typeof entry !== "object") return null;
  return {
    name: strOrNull(entry.name),
    approved: oneOf(entry.approved, ["dev", "me", "everyone"], "dev"),
  };
}

/**
 * How the chat's agent works the list. Hands-on: it does each item itself, in the chat.
 * Realtime: it plans, hands items to background helpers and stays free for Rigo's next note.
 * Queue: Rigo's feedback is saved and nothing is sent (no tokens) until he hands the batch over.
 */
export type WorkMode = "handson" | "realtime" | "queue";
const WORK_MODES: ReadonlyArray<WorkMode> = ["handson", "realtime", "queue"];

export interface ItemsMeta {
  readonly mode: WorkMode;
  /** The hub's version of Rigo's latest change, and the latest one the agent has read. */
  readonly humanVersion: number;
  readonly agentSeen: number;
}

export function parseItemsMeta(body: unknown): ItemsMeta {
  const entry = (body ?? {}) as Record<string, unknown>;
  return {
    mode: oneOf(entry.mode, WORK_MODES, entry.mode === "async" ? "realtime" : "handson"),
    humanVersion: num(entry.humanVersion),
    agentSeen: num(entry.agentSeen),
  };
}

const MODE_ASK: Record<WorkMode, string> = {
  handson:
    "Hands-on: work the top item yourself, here in the chat, and wait for Rigo's answer when you ask.",
  queue:
    "Queue: Rigo saved this feedback and is handing the batch over now; he may not be watching. Plan the whole batch, hand items (or groups of related items) to background helpers in their own worktrees, skip items blocked on a question, stop each at Test (never production, never Done), and finish with one summary note on the top item.",
  realtime:
    "Realtime: Rigo keeps giving feedback while you work. Plan, post the plan on the items, hand each item (or group of related items) to a background helper in its own worktree, and reply in a line or two so you're free for his next message. Results come back on the items as test cards; stop each at Test (never production, never Done).",
};

/** The message that tells the chat's agent what Rigo changed in its Work Items. */
export function itemsChangedMessage(
  items: ReadonlyArray<Pick<WorkItem, "number" | "title" | "unread" | "stashed">>,
  mode: WorkMode,
): string | null {
  const changed = items.filter((item) => item.unread.length > 0);
  if (changed.length === 0) return null;
  const lines = changed.map(
    (item) =>
      `- #${item.number} ${item.title}${item.stashed ? " (stashed)" : ""}: ${item.unread.join("; ")}`,
  );
  return [
    "Rigo updated this chat's Work Items:",
    ...lines,
    "",
    MODE_ASK[mode],
    "Read the list with `node ~/.claude/skills/dev-desk/desk.mjs items show`, then follow the Work Items loop in the dev-desk skill.",
  ].join("\n");
}

export function parseWorkItems(body: unknown): ReadonlyArray<WorkItem> {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  return items.flatMap((raw) => {
    const entry = raw as Record<string, unknown> | null;
    if (!entry || typeof entry.id !== "string" || typeof entry.title !== "string") return [];
    const summary = (entry.summary ?? {}) as Record<string, unknown>;
    return [
      {
        id: entry.id,
        number: num(entry.number),
        type: oneOf(entry.type, ["bug", "fix", "feature"], "bug"),
        title: entry.title,
        details: strOrNull(entry.details),
        area: strOrNull(entry.area),
        link: strOrNull(entry.link),
        right: strOrNull(entry.right),
        images: strings(entry.images),
        urgent: entry.urgent === true,
        pinned: entry.pinned === true,
        stashed: entry.stashed === true,
        flag: parseFlag(entry.flag),
        flagged: typeof entry.flagged === "boolean" ? entry.flagged : entry.type === "feature",
        unread: strings(entry.unread),
        status: oneOf(entry.status, ["added", "sorted", "agent", "test", "done"], "added"),
        updatedAt: str(entry.updatedAt),
        comments: Array.isArray(entry.comments)
          ? entry.comments.flatMap((comment) => parseComment(comment) ?? [])
          : [],
        summary: {
          tests: num(summary.tests),
          toTest: num(summary.toTest),
          failed: num(summary.failed),
          questions: num(summary.questions),
          needsYou: summary.needsYou === true,
        },
      },
    ];
  });
}

/**
 * The list's groups, in order: pinned, what needs Rigo, what an agent has, what's new, what's
 * done, and stashed (set aside; folded in the list).
 */
/**
 * The release flag key the code checks for this item: the item's own id. Items named by hand
 * before ids were used keep that name.
 */
export const flagKey = (item: Pick<WorkItem, "id" | "flag">): string => item.flag?.name ?? item.id;

/** A link shown without its scheme or trailing slash: host, then path. */
export function cleanUrl(url: string): { readonly host: string; readonly rest: string } {
  try {
    const parsed = new URL(url);
    const rest = `${parsed.pathname}${parsed.search}${parsed.hash}`.replace(/\/$/, "");
    return { host: parsed.host, rest: rest === "/" ? "" : rest };
  } catch {
    return { host: url, rest: "" };
  }
}

/** Groups that start folded; an item open in one still shows. "Agent on it" sits at the bottom. */
export const FOLDED_GROUPS: ReadonlySet<string> = new Set(["agent", "stashed"]);

export function groupItems(items: ReadonlyArray<WorkItem>) {
  const byRecent = (a: WorkItem, b: WorkItem) => b.updatedAt.localeCompare(a.updatedAt);
  const active = items.filter((item) => !item.stashed);
  const pinned = active.filter((item) => item.pinned).toSorted(byRecent);
  const unpinned = active.filter((item) => !item.pinned);
  const needsYou = unpinned.filter((item) => item.summary.needsYou).toSorted(byRecent);
  const rest = unpinned.filter((item) => !item.summary.needsYou);
  return [
    { id: "pinned", label: "Pinned", items: pinned },
    { id: "you", label: "Needs you", items: needsYou },
    {
      id: "new",
      label: "New",
      items: rest
        .filter((item) => item.status === "added" || item.status === "sorted")
        .toSorted((a, b) => Number(b.urgent) - Number(a.urgent) || a.number - b.number),
    },
    {
      id: "done",
      label: "Done",
      items: rest.filter((item) => item.status === "done").toSorted(byRecent),
    },
    {
      id: "agent",
      label: "Agent on it",
      items: rest
        .filter((item) => item.status === "agent" || item.status === "test")
        .toSorted(byRecent),
    },
    {
      id: "stashed",
      label: "Stashed",
      items: items.filter((item) => item.stashed).toSorted(byRecent),
    },
  ] as const;
}

/** The latest result for each test card. */
export function testOutcomes(item: WorkItem): ReadonlyMap<string, "pass" | "fail" | null> {
  const outcomes = new Map<string, "pass" | "fail" | null>();
  for (const comment of item.comments) {
    if (comment.kind === "test" && !outcomes.has(comment.id)) outcomes.set(comment.id, null);
    if (comment.kind === "result" && comment.testId && outcomes.has(comment.testId))
      outcomes.set(comment.testId, comment.outcome);
  }
  return outcomes;
}

export interface ItemDraft {
  type: ItemType;
  title: string;
  details: string;
  area: string;
  link: string;
  right: string;
  urgent: boolean;
}

export const emptyDraft = (): ItemDraft => ({
  type: "bug",
  title: "",
  details: "",
  area: "",
  link: "",
  right: "",
  urgent: false,
});

/**
 * The quick shorthand: `bug: title @area !` on the first line, then `- details`, `> what right
 * looks like`, `link <url>`. Anything else is a detail line.
 */
export function parseShorthand(text: string): ItemDraft {
  const draft = emptyDraft();
  const details: Array<string> = [];
  const right: Array<string> = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (!draft.title) {
      let rest = line;
      const typed = /^(bug|fix|feat|feature)\s*:\s*/i.exec(rest);
      if (typed) {
        const word = typed[1]!.toLowerCase();
        draft.type = word === "bug" ? "bug" : word === "fix" ? "fix" : "feature";
        rest = rest.slice(typed[0].length);
      }
      const area = /(?:^|\s)@([\w-]+)/.exec(rest);
      if (area) {
        draft.area = area[1]!;
        rest = rest.replace(area[0], " ");
      }
      if (/(^|\s)!(\s|$)/.test(rest) || rest.trim().endsWith("!")) {
        draft.urgent = true;
        rest = rest.replace(/(^|\s)!+(?=\s|$)/g, " ").replace(/!+\s*$/, "");
      }
      draft.title = rest.replace(/\s+/g, " ").trim();
      continue;
    }
    if (line.startsWith("- ")) details.push(line.slice(2).trim());
    else if (line.startsWith(">")) right.push(line.slice(1).trim());
    else if (/^link\s+/i.test(line)) draft.link = line.replace(/^link\s+/i, "").trim();
    else details.push(line);
  }
  draft.details = details.map((entry) => `- ${entry}`).join("\n");
  draft.right = right.join("; ");
  return draft;
}

export const imageUrl = (id: string) => `/fleet/workpages/images/${encodeURIComponent(id)}`;
