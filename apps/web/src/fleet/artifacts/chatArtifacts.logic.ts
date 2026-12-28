/**
 * A chat's artifacts as its Artifacts pop-up shows them (fleet/hub/chatArtifacts.mjs builds
 * the list; Rigo's notes come from /fleet/my-notes, his signed-in page only). Pure.
 */

export type ArtifactGroup = "long" | "short";
export type CharterStatus =
  | "draft"
  | "for-review"
  | "reviewed"
  | "in-progress"
  | "done"
  | "replaced"
  | "dropped";
export type WriteupStatus = "draft" | "for-review" | "reviewed" | "dropped";
export type NoteStatus = "active" | "archived";
export type MilestoneState =
  | "done"
  | "at-your-test"
  | "waiting"
  | "in-progress"
  | "next"
  | "planned";

export interface CharterSet {
  readonly number: number;
  readonly title: string;
  readonly status: CharterStatus;
  /** The charter's own page (/a/<id>), when it has one. */
  readonly page: string | null;
  readonly outcome: string;
  readonly inScope: ReadonlyArray<string>;
  readonly outOfScope: ReadonlyArray<string>;
  readonly risks: ReadonlyArray<string>;
  readonly definitions: ReadonlyArray<{ readonly term: string; readonly meaning: string }>;
  readonly milestones: ReadonlyArray<{
    readonly label: string | null;
    readonly title: string;
    readonly estimate: string | null;
    readonly number: number | null;
    readonly state: MilestoneState;
  }>;
  readonly updatedAt: string | null;
}

export interface ArtifactPage {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string | null;
  readonly group: ArtifactGroup;
  /** Null: nobody gave it one and it hasn't changed in two weeks (Inactive). */
  readonly status: CharterStatus | WriteupStatus | null;
  /** The Work Items that link to it. */
  readonly items: ReadonlyArray<number>;
}

/** The chat's living doc (its newest), with the version that last changed each tab. */
export interface ChatDoc {
  readonly id: string;
  readonly title: string;
  readonly version: number;
  readonly tabs: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly version: number;
  }>;
}

export interface ChatArtifacts {
  readonly charters: ReadonlyArray<CharterSet>;
  readonly artifacts: ReadonlyArray<ArtifactPage>;
  readonly doc?: ChatDoc | null;
}

export interface MyNote {
  readonly id: string;
  readonly thread: string;
  readonly title: string;
  readonly text: string;
  readonly images: ReadonlyArray<string>;
  readonly status: NoteStatus;
  readonly updatedAt: string;
}

export const EMPTY_ARTIFACTS: ChatArtifacts = { charters: [], artifacts: [] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const texts = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
const numberOr = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) ? value : null;

export const CHARTER_STEPS: ReadonlyArray<CharterStatus> = [
  "draft",
  "for-review",
  "reviewed",
  "in-progress",
  "done",
];
export const CHARTER_EXITS: ReadonlyArray<CharterStatus> = ["replaced", "dropped"];
export const WRITEUP_STEPS: ReadonlyArray<WriteupStatus> = ["draft", "for-review", "reviewed"];
export const WRITEUP_EXITS: ReadonlyArray<WriteupStatus> = ["dropped"];
export const NOTE_STEPS: ReadonlyArray<NoteStatus> = ["active", "archived"];

const CHARTER_STATUSES = new Set<string>([...CHARTER_STEPS, ...CHARTER_EXITS]);
const WRITEUP_SET = new Set<string>([...WRITEUP_STEPS, ...WRITEUP_EXITS]);
const MILESTONE_STATES = new Set<string>([
  "done",
  "at-your-test",
  "waiting",
  "in-progress",
  "next",
  "planned",
]);

export const STATUS_LABELS: Record<CharterStatus | WriteupStatus | NoteStatus, string> = {
  draft: "Draft",
  "for-review": "For review",
  reviewed: "Reviewed",
  "in-progress": "In progress",
  done: "Done",
  replaced: "Replaced",
  dropped: "Dropped",
  active: "Active",
  archived: "Archived",
};

export const MILESTONE_LABELS: Record<MilestoneState, string> = {
  done: "Done",
  "at-your-test": "At your test",
  waiting: "Waiting",
  "in-progress": "In progress",
  next: "Next",
  planned: "Planned",
};

/** What each step means, on hover (Rigo's round 2 sketch). */
export const STATUS_TIPS: Partial<Record<CharterStatus | WriteupStatus | NoteStatus, string>> = {
  draft: "The agent is writing it; you needn't look yet.",
  "for-review": "Waiting on you to approve or change it.",
  reviewed: "You approved it.",
  "in-progress": "The first milestone has started.",
  done: "The last milestone passed. Kept as the record.",
  replaced: "A newer one took its place. Pick another step to bring it back.",
  dropped: "Not going ahead. Pick another step to bring it back.",
  active: "You're still using it.",
  archived: "Out of the way, kept. Only you see it.",
};

export function parseChatArtifacts(body: unknown): ChatArtifacts {
  if (!isObject(body)) return EMPTY_ARTIFACTS;
  const charters = (Array.isArray(body.charters) ? body.charters : [])
    .filter(isObject)
    .flatMap((entry): CharterSet[] => {
      const number = numberOr(entry.number);
      const status = text(entry.status);
      if (number === null || !CHARTER_STATUSES.has(status)) return [];
      return [
        {
          number,
          title: text(entry.title),
          status: status as CharterStatus,
          page: text(entry.page) || null,
          outcome: text(entry.outcome),
          inScope: texts(entry.inScope),
          outOfScope: texts(entry.outOfScope),
          risks: texts(entry.risks),
          definitions: (Array.isArray(entry.definitions) ? entry.definitions : [])
            .filter(isObject)
            .map((d) => ({ term: text(d.term), meaning: text(d.meaning) })),
          milestones: (Array.isArray(entry.milestones) ? entry.milestones : [])
            .filter(isObject)
            .map((m) => ({
              label: text(m.label) || null,
              title: text(m.title),
              estimate: text(m.estimate) || null,
              number: numberOr(m.number),
              state: (MILESTONE_STATES.has(text(m.state))
                ? text(m.state)
                : "planned") as MilestoneState,
            })),
          updatedAt: text(entry.updatedAt) || null,
        },
      ];
    });
  const artifacts = (Array.isArray(body.artifacts) ? body.artifacts : [])
    .filter(isObject)
    .flatMap((entry): ArtifactPage[] => {
      const id = text(entry.id);
      if (!/^[a-z0-9]{12}$/.test(id)) return [];
      const group: ArtifactGroup = entry.group === "long" ? "long" : "short";
      const status = text(entry.status);
      const known = group === "long" ? CHARTER_STATUSES.has(status) : WRITEUP_SET.has(status);
      return [
        {
          id,
          title: text(entry.title) || "Untitled page",
          updatedAt: text(entry.updatedAt) || null,
          group,
          status: known ? (status as CharterStatus | WriteupStatus) : null,
          items: (Array.isArray(entry.items) ? entry.items : []).filter(
            (n): n is number => typeof n === "number",
          ),
        },
      ];
    });
  return { charters, artifacts, doc: parseChatDoc(body.doc) };
}

function parseChatDoc(entry: unknown): ChatDoc | null {
  if (!isObject(entry)) return null;
  const id = text(entry.id);
  const version = numberOr(entry.version);
  if (!/^[a-z0-9]{12}$/.test(id) || version === null) return null;
  const tabs = (Array.isArray(entry.tabs) ? entry.tabs : []).filter(isObject).flatMap((tab) => {
    const key = text(tab.key);
    return key ? [{ key, title: text(tab.title) || key, version: numberOr(tab.version) ?? 0 }] : [];
  });
  return { id, title: text(entry.title) || "Doc", version, tabs };
}

export function parseMyNotes(body: unknown): ReadonlyArray<MyNote> {
  if (!isObject(body) || !Array.isArray(body.notes)) return [];
  return body.notes.filter(isObject).flatMap((entry): MyNote[] => {
    const id = text(entry.id);
    if (!id) return [];
    return [
      {
        id,
        thread: text(entry.thread),
        title: text(entry.title),
        text: text(entry.text),
        images: texts(entry.images),
        status: entry.status === "archived" ? "archived" : "active",
        updatedAt: text(entry.updatedAt),
      },
    ];
  });
}

/** Whether an artifact shows under Active: write-ups leave once Reviewed (they're the record). */
export function isActive(
  group: ArtifactGroup | "note",
  status: CharterStatus | WriteupStatus | NoteStatus | null,
): boolean {
  if (status === null) return false;
  if (group === "note") return status === "active";
  if (group === "short") return status === "draft" || status === "for-review";
  return status !== "done" && status !== "replaced" && status !== "dropped";
}

/** One row of the pop-up's list. */
export type ArtifactRow =
  | { readonly kind: "charter"; readonly key: string; readonly charter: CharterSet }
  | { readonly kind: "page"; readonly key: string; readonly page: ArtifactPage }
  | { readonly kind: "note"; readonly key: string; readonly note: MyNote };

export interface ArtifactSection {
  readonly title: "Long term" | "Short term" | "My notes";
  readonly rows: ReadonlyArray<ArtifactRow>;
}

/** The list for one tab (Active or Inactive), grouped Long term, Short term, My notes. */
export function artifactSections(
  artifacts: ChatArtifacts,
  notes: ReadonlyArray<MyNote>,
  active: boolean,
): ReadonlyArray<ArtifactSection> {
  const long: ArtifactRow[] = [
    ...artifacts.charters
      .filter((charter) => isActive("long", charter.status) === active)
      .map((charter) => ({ kind: "charter" as const, key: `c${charter.number}`, charter })),
    ...artifacts.artifacts
      .filter((page) => page.group === "long" && isActive("long", page.status) === active)
      .map((page) => ({ kind: "page" as const, key: page.id, page })),
  ];
  const short: ArtifactRow[] = artifacts.artifacts
    .filter((page) => page.group === "short" && isActive("short", page.status) === active)
    .map((page) => ({ kind: "page" as const, key: page.id, page }));
  const mine: ArtifactRow[] = notes
    .filter((note) => isActive("note", note.status) === active)
    .map((note) => ({ kind: "note" as const, key: note.id, note }));
  const sections: ArtifactSection[] = [
    { title: "Long term", rows: long },
    { title: "Short term", rows: short },
    { title: "My notes", rows: mine },
  ];
  return sections.filter((section) => section.rows.length > 0);
}

/** How many are Active: the count on the Artifacts button. */
export function activeCount(artifacts: ChatArtifacts, notes: ReadonlyArray<MyNote>): number {
  return artifactSections(artifacts, notes, true).reduce(
    (total, section) => total + section.rows.length,
    0,
  );
}

/** A note's name in the list: its title, else its first line. */
export function noteName(note: Pick<MyNote, "title" | "text">): string {
  const first =
    note.text
      .split("\n")
      .find((line) => line.trim())
      ?.trim() ?? "";
  return note.title.trim() || first.slice(0, 80) || "Untitled note";
}

/** The pictures pasted or dropped: only images, at most `room` of them. */
export function picturesOf(files: Iterable<File>, room: number): ReadonlyArray<File> {
  return [...files].filter((file) => file.type.startsWith("image/")).slice(0, Math.max(0, room));
}
