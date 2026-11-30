/**
 * Fleet fork: hub test sheets, for the Now tab and an item's Review tab. A sheet is matched to an
 * item by the story sheet the Desk made for it, a "#<n>" in its title that names the item or one
 * of its pull requests, or the chat recorded on the item having published it.
 */
import { type RefObject, useEffect, useEffectEvent, useState } from "react";

import type { CardChatState } from "./boardCards.logic";
import { type DeskItem, itemByTitleRef } from "./desk.logic";
import { useSendToChat } from "./deskSend";
import { type DeskNotes, focusedThreads } from "./deskNotes.logic";
import { hubPushConnected, onHubChange } from "./hubEvents";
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

/** Closes a sheet (off the Board; its link still opens it), or reopens it. */
export async function closeSheet(id: string, closed: boolean): Promise<boolean> {
  const response = await fetch(`/fleet/artifacts/${encodeURIComponent(id)}/close`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ closed }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return response?.ok === true;
}

/** The parts of a full sheet the Review tab shows above the checks. */
interface SheetDetail {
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

const SHEET_POLL_MS = 60_000;

/** Every test sheet on the hub, refreshed each minute while the page is visible. */
export function useHubSheets(): SheetSummary[] {
  const [sheets, setSheets] = useState<SheetSummary[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the hub's artifact list for test sheets while open
  useEffect(() => {
    let live = true;
    const load = () =>
      fetch("/fleet/artifacts", { signal: AbortSignal.timeout(10_000) })
        .then((response) => (response.ok ? response.json() : null))
        .then(
          (body: { artifacts?: Array<SheetSummary & { kind: string }> } | null) => {
            if (live && body?.artifacts) {
              setSheets(body.artifacts.filter((artifact) => artifact.kind === "sheet"));
            }
          },
          () => undefined,
        );
    void load();
    const stopPush = onHubChange("sheets", () => void load());
    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !hubPushConnected()) void load();
    }, SHEET_POLL_MS);
    return () => {
      live = false;
      stopPush();
      clearInterval(timer);
    };
  }, []);
  return sheets;
}

/** One sheet's app block and rows, loaded when the Review tab shows it. */
export function useSheetDetail(id: string | null): SheetDetail | null {
  const [detail, setDetail] = useState<SheetDetail | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the sheet from the hub when the shown sheet changes
  useEffect(() => {
    if (!id) return;
    let live = true;
    fetch(`/fleet/artifacts/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
      .then((response) => (response.ok ? response.json() : null))
      .then(
        (body: (SheetDetail & { app?: SheetDetail["app"] }) | null) => {
          if (live && body) {
            const rows = (body as { state?: { rows?: Record<string, { status?: string }> } }).state
              ?.rows;
            setDetail({
              id,
              app: body.app ?? null,
              checklist: body.checklist === true,
              where: body.where?.env === "dev" || body.where?.env === "live" ? body.where : null,
              rows: body.rows ?? [],
              results: Object.fromEntries(
                Object.entries(rows ?? {}).flatMap(([rowId, row]) =>
                  row.status ? [[rowId, row.status]] : [],
                ),
              ),
            });
          }
        },
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [id]);
  return detail?.id === id ? detail : null;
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

/**
 * The sheet in `frame` hands its page its Submit (results go to the work chat) and, when
 * `onOpenLink` is given, its link clicks. Nothing else's messages are listened to.
 */
export function useSheetRelay(
  frame: RefObject<HTMLIFrameElement | null>,
  chat: CardChatState | null,
  title: string,
  onOpenLink?: (url: string) => void,
  /** After the chat got his submitted results. */
  onSubmitted?: () => void,
) {
  const sendToChat = useSendToChat();
  const openLink = useEffectEvent((url: string) => onOpenLink?.(url));
  const relaySubmit = useEffectEvent((id: string | undefined, submitted: string) => {
    const reply = (ok: boolean) =>
      frame.current?.contentWindow?.postMessage({ type: "t3-page:result", id, ok }, "*");
    if (!chat) {
      reply(false);
      return;
    }
    void sendToChat(
      chat,
      `Rigo submitted the test sheet "${title}":\n\n${submitted}\n\nRead the full results and his notes (t3-artifacts), fix what failed, tick the acceptance criteria that passed, then hand it back for a re-check or wrap up.`,
    ).then((ok) => {
      reply(ok);
      if (ok) onSubmitted?.();
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- relays the embedded sheet's link clicks and Submit
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const message = event.data as { type?: string; id?: string; text?: string; url?: string };
      if (message?.type === "t3-page:open" && typeof message.url === "string") {
        openLink(message.url);
      } else if (message?.type === "t3-page:send" && typeof message.text === "string") {
        relaySubmit(message.id, message.text);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frame]);
}
