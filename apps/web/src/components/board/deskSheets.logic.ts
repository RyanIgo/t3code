/**
 * Fleet fork: the pure side of hub test sheets (what a sheet tests, whose turn it is), shared by
 * the Board and the hub's status. deskSheets.ts adds the fetching hooks.
 */
import { type DeskItem, itemByTitleRef } from "./desk.logic";
import { type DeskNotes, focusedThreads } from "./deskNotes.logic";
import { boardHref } from "./boardSearch.logic";

interface SheetCounts {
  readonly total: number;
  readonly pass: number;
  readonly fail: number;
  readonly skip: number;
  readonly blocked: number;
  /** Checks the chat fixed that haven't been tested again yet (from a newer hub). */
  readonly retest?: number;
  /** Checks answered with a note but no pass/fail: feedback for the chat (from a newer hub). */
  readonly noted?: number;
}

/** A hub test sheet as the artifact list gives it. */
export interface SheetSummary {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
  /** The chat that published it, when it was published from one. */
  readonly thread: { readonly threadId: string; readonly environmentId?: string } | null;
  readonly counts: SheetCounts;
  /** When Rigo last pressed Submit (from a newer hub). */
  readonly submittedAt?: string | null;
  /** Dev or Live, and the app it opens (from a newer hub). */
  readonly env?: "dev" | "live" | null;
  readonly appUrl?: string | null;
  /** When Rigo closed it: off the Board until it's reopened or republished. */
  readonly closedAt?: string | null;
  /** It says how to start the app, or it's a checklist with nothing to run (from a newer hub). */
  readonly runnable?: boolean;
}

/** What to send a chat whose sheet doesn't say how to run what it tests. */
export const completeSheetAsk = (pageUrl: string) =>
  `The test sheet ${pageUrl} doesn't say how to run what it tests. Republish it with the same id (t3-artifacts skill): add the app block (url on this machine's Tailscale address, the one-line start command, machine) and a url or links on every check. Start the app first if it isn't running. If what it tests has shipped or no longer matters, say so in one line instead.`;

/** The parts of a full sheet the Review tab shows above the checks. */
export interface SheetDetail {
  readonly id: string;
  readonly app: { readonly url: string; readonly start?: string; readonly machine?: string } | null;
  /** A plain checklist: nothing runs, so no start command. */
  readonly checklist?: boolean;
  /** Dev (a test build, opens beside) or Live (production data, opens split screen). */
  readonly where: { readonly env: "dev" | "live"; readonly why?: string } | null;
  readonly rows: ReadonlyArray<{
    readonly goTo?: string;
    readonly id?: string;
    readonly title?: string;
    readonly url?: string;
    readonly links?: ReadonlyArray<{ readonly url?: string; readonly label?: string }>;
    readonly detail?: string;
  }>;
  /** Each check's result, by row id. */
  readonly results: Readonly<Record<string, string>>;
}

/** Checks not yet marked. A note counts as an answer: it's feedback for the chat. */
export const uncheckedRows = (counts: SheetCounts) =>
  Math.max(
    0,
    counts.total - counts.pass - counts.fail - counts.skip - counts.blocked - (counts.noted ?? 0),
  );

/** Every check answered and the results sent: nothing left on it for Rigo. */
export const sheetFinished = (sheet: SheetSummary) =>
  sheet.counts.total > 0 && uncheckedRows(sheet.counts) === 0 && sheetTurn(sheet) === "agent";

/**
 * Whose move a sheet is. "agent": Rigo submitted and the chat hasn't republished since (its
 * fixes come back as re-tests). "rigo": checks left or re-tests. "clean": every check passed or
 * skipped. "issues": answered, with failures or notes, and not submitted.
 */
export function sheetTurn(sheet: SheetSummary): "agent" | "rigo" | "clean" | "issues" {
  const { fail, blocked } = sheet.counts;
  const retest = sheet.counts.retest ?? 0;
  const noted = sheet.counts.noted ?? 0;
  if (retest > 0) return "rigo";
  const submitted =
    sheet.submittedAt != null && Date.parse(sheet.submittedAt) >= Date.parse(sheet.updatedAt);
  if (uncheckedRows(sheet.counts) === 0 && fail + blocked + noted === 0) return "clean";
  if (submitted) return "agent";
  return uncheckedRows(sheet.counts) > 0 ? "rigo" : "issues";
}

/** Each "#n" a title names, with the repo written before it when there is one. */
function titleRefs(title: string): Array<{ repo: string | null; number: number }> {
  return [...title.matchAll(/(?:([\w.-]+)\s?)?#(\d+)/g)].map((match) => ({
    repo: /^[a-z][\w.-]*-[\w.-]+$/i.test(match[1] ?? "") ? (match[1] ?? "").toLowerCase() : null,
    number: Number(match[2]),
  }));
}

/**
 * The sheets that test one pull request: their title names its repo and number, or only its
 * number when the sheet belongs to the same app.
 */
export function sheetsTestingPr(
  sheets: ReadonlyArray<SheetSummary>,
  pr: {
    readonly repo: string;
    readonly number: number;
    readonly app: string | null;
    /** The item the PR closes: a sheet named for it ("foundation#103 …") tests the PR too. */
    readonly item?: { readonly repo: string | null; readonly number: number | null } | null;
  },
  appOf: (sheet: SheetSummary) => string,
): SheetSummary[] {
  const short = (full: string | null | undefined) => full?.split("/").pop()?.toLowerCase() ?? "";
  const names = (ref: { repo: string | null }, repo: string) =>
    ref.repo === repo || (ref.repo === null && pr.app !== null);
  return sheets.filter((sheet) =>
    titleRefs(sheet.title).some(
      (ref) =>
        (ref.number === pr.number &&
          names(ref, short(pr.repo)) &&
          (ref.repo !== null || appOf(sheet) === pr.app)) ||
        (pr.item?.number != null &&
          ref.number === pr.item.number &&
          names(ref, short(pr.item.repo ?? pr.repo)) &&
          (ref.repo !== null || appOf(sheet) === pr.app)),
    ),
  );
}

/** A sheet an agent left without the app block or a single link to open. */
export function sheetIsIncomplete(detail: SheetDetail): boolean {
  if (detail.checklist) return false;
  return (
    !detail.app?.url ||
    !detail.app.start ||
    !detail.rows.some(
      (row) =>
        row.url || row.goTo || (row.links?.length ?? 0) > 0 || /https?:\/\//.test(row.detail ?? ""),
    )
  );
}

/** The sheets that review an item, newest first. */
export function sheetsForItem(
  sheets: ReadonlyArray<SheetSummary>,
  item: DeskItem,
  notes: DeskNotes,
): SheetSummary[] {
  // Only the chat recorded on the item: a chat that touched many items (a living list) doesn't
  // make its sheets this item's.
  const threads = focusedThreads(notes, item.url);
  const storySheet = item.url ? notes.sheets[item.url]?.id : undefined;
  const short = (repo: string | null | undefined) => repo?.split("/").pop()?.toLowerCase() ?? null;
  const mine = [
    { repo: short(item.repo), number: item.number },
    ...item.pullRequests.map((pr) => ({
      repo: short(/github\.com\/[\w.-]+\/([\w.-]+)\/pull\//.exec(pr.url)?.[1] ?? item.repo),
      number: pr.number,
    })),
  ];
  // Numbers repeat across repos: a title naming another repo isn't this item's.
  const isMine = (ref: { repo: string | null; number: number }) =>
    mine.some(
      (own) =>
        own.number === ref.number &&
        (ref.repo === null || own.repo === null || ref.repo === own.repo),
    );
  // A chat often reviews several PRs, so its sheets count only when their title doesn't name
  // some other item.
  const reviews = (sheet: SheetSummary) => {
    if (sheet.id === storySheet) return true;
    const named = titleRefs(sheet.title);
    if (named.some(isMine)) return true;
    return named.length === 0 && sheet.thread !== null && threads.has(sheet.thread.threadId);
  };
  return sheets
    .filter(reviews)
    .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/**
 * The item a sheet reviews: the item its chat is on, the story it was made from, or the item (or
 * PR) its title names by number, open ones first. Null when nothing matches.
 */
export function itemForSheet(
  sheet: SheetSummary,
  items: ReadonlyArray<DeskItem>,
  notes: DeskNotes,
): DeskItem | null {
  const byUrl = new Map(items.flatMap((item) => (item.url ? [[item.url, item]] : [])));
  const threadId = sheet.thread?.threadId;
  const focusUrl = threadId
    ? notes.work[threadId]?.items.findLast((span) => span.until === null)?.url
    : undefined;
  if (focusUrl && byUrl.has(focusUrl)) return byUrl.get(focusUrl) ?? null;
  for (const [url, story] of Object.entries(notes.sheets)) {
    if (story.id === sheet.id && byUrl.has(url)) return byUrl.get(url) ?? null;
  }
  return itemByTitleRef(sheet.title, items);
}

/** The sheets that test a pull request: those whose title names its number, newest first. */
export function sheetsForPullRequest(
  sheets: ReadonlyArray<SheetSummary>,
  number: number | null | undefined,
): SheetSummary[] {
  if (number == null) return [];
  return sheets
    .filter((sheet) =>
      [...sheet.title.matchAll(/#(\d+)/g)].some((match) => Number(match[1]) === number),
    )
    .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** The Board's Test page for a sheet: the sheet with its work chat, for the left half of the screen. */
export const testPageUrl = (sheetId: string) => boardHref({ stage: "test", id: sheetId });
