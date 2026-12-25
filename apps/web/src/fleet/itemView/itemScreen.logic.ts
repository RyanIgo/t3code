import { clipWords, type WaitingAsk } from "../ticketView/waiting.logic";
import { type ItemComment, openComments, type WorkItem } from "../workItems/workItems";

const CHAT_ID = /\b(?:thread|mcp:launch|delegated-task):[\w:%.-]*[\w%]/g;
const CODE_ID =
  /(?:\b(?:at|commit|sha|flag|build)\s+)?\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,64}\b/g;
const tidy = (text: string) =>
  text
    .replace(/[([]\s*[)\]]/g, "")
    .replace(/:\s*:/g, ":")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.;:])/g, "$1")
    .replace(/^[\s:;,]+/, "")
    .trim();

/** A message without chat ids, which mean nothing to a reader. */
const withoutChatIds = (text: string): string => tidy(text.replace(CHAT_ID, ""));

/** A line in plain words: no chat ids, commits or flags; web addresses stay whole. */
const plainLine = (text: string): string =>
  tidy(
    text
      .split(/(https?:\/\/\S+)/)
      .map((part, index) =>
        index % 2 === 1 ? part : part.replace(CHAT_ID, "").replace(CODE_ID, ""),
      )
      .join(""),
  );

const LINE_MAX = 180;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The first sentence of a long text, cut at a word when even that is long. */
function firstSentence(text: string): string {
  const line = plainLine(text.split("\n").find((part) => part.trim() !== "") ?? "");
  const sentence = /^(.{24,}?[.?!]['"”’]?)\s/.exec(line)?.[1] ?? line;
  return clipWords(capital(sentence), LINE_MAX);
}

// "Rigo 2026-12-15 (screenshot of …): 'what he said'": who and when, before his words.
const SAID_BY = /^Rigo\b[^:(]{0,60}(?:\([^)]{0,200}\))?[^:(]{0,60}:\s*/;
const STAGE = /^(?:planned|helper|building|merged):\s*/i;

const MOVE_NEXT: Record<WorkItem["summary"]["move"], string> = {
  you: "Your move.",
  agent: "Nothing for you: the agent is on it.",
  waiting: "Nothing for you: it's waiting on something else.",
  parked: "Nothing: it's parked.",
  new: "The agent picks it up.",
  done: "Nothing: it's done.",
};

export interface ItemLines {
  readonly asked: string;
  readonly stands: string;
  readonly next: string;
  /** He wrote after the agent last set these lines. */
  readonly stale: boolean;
}

/** The start of a line of Markdown as plain words, for a message folded to one line. */
export const plainStart = (line: string): string =>
  line.replace(/^\s*(?:#+|[-*]|\d+\.)\s+/, "").replace(/\*\*|`/g, "");

/**
 * The item in three lines. The agent writes them; until it does they come from what is on record:
 * the start of the request, the latest check-in or note cut to a sentence, and whose move it is.
 */
export function itemLines(
  item: WorkItem,
  asks: ReadonlyArray<WaitingAsk>,
  options: { readonly testing?: boolean } = {},
): ItemLines {
  const { forYou, progress } = item;
  const said = item.details?.replace(SAID_BY, "");
  const note = item.comments.findLast(
    (comment) => comment.by === "agent" && comment.kind === "note",
  );
  // A check-in since the agent wrote the line is the newer word.
  const written = forYou.stands && (progress?.at ?? "") <= (forYou.at ?? "") ? forYou.stands : null;
  const latest = progress?.text ?? note?.text ?? null;
  const first = asks[0];
  const more = asks.length > 1 ? `, and ${asks.length - 1} more` : "";
  const done = item.status === "done";
  return {
    asked: forYou.asked
      ? plainLine(forYou.asked)
      : said
        ? clipWords(capital(plainLine(said)), 400)
        : item.title,
    stands:
      done && item.summary.wontDo
        ? `Won't do: ${item.summary.wontDo}`
        : written
          ? plainLine(written)
          : latest
            ? firstSentence(latest.replace(STAGE, ""))
            : "No updates yet.",
    next: first
      ? `You: ${
          first.kind === "test"
            ? options.testing
              ? "review it below"
              : "try the test below"
            : first.kind === "question"
              ? "answer the question below"
              : "answer what's below"
        }${more}.`
      : done || !forYou.next || forYou.stale
        ? MOVE_NEXT[item.summary.move]
        : plainLine(forYou.next),
    stale: !done && forYou.stale && Boolean(forYou.asked || forYou.stands || forYou.next),
  };
}

interface Entry {
  readonly id: string;
  readonly at: string;
}
export interface Said extends Entry {
  readonly kind: "said";
  readonly who: "you" | "agent";
  /** What it is when it isn't a plain message: "Asked you", "Feedback". */
  readonly label: string | null;
  readonly text: string;
  readonly images: ReadonlyArray<string>;
}
export interface Decided extends Entry {
  readonly kind: "decided";
  /** The question it answers, when it came from one. */
  readonly question: string | null;
  readonly text: string;
}
export interface Result extends Entry {
  readonly kind: "result";
  readonly outcome: "pass" | "fail";
  readonly test: string | null;
  readonly testId: string | null;
  readonly text: string;
  readonly images: ReadonlyArray<string>;
  /** The test's latest result, which he can still change. */
  readonly current: boolean;
}
export interface Updates extends Entry {
  readonly kind: "updates";
  readonly lines: ReadonlyArray<{
    readonly id: string;
    readonly at: string;
    readonly text: string;
  }>;
}
export type ThreadEntry = Said | Decided | Result | Updates;

/** Agent posts that say where the work is, not something to read: they fold together. */
const isRoutine = (comment: ItemComment): boolean =>
  comment.withdrawnAt !== null ||
  (comment.by === "agent" &&
    comment.kind === "note" &&
    comment.images.length === 0 &&
    (STAGE.test(comment.text) || /^merged\b/i.test(comment.text)));

const firstLine = (text: string) => text.split("\n").find((line) => line.trim() !== "") ?? "";

/**
 * The item's thread, oldest first: the request, what he and the agent wrote, tests and how they
 * went, decisions and feedback. What still waits on him isn't here: it stands below the thread.
 */
export function itemThread(
  item: WorkItem,
  options: { readonly testing?: boolean } = {},
): ReadonlyArray<ThreadEntry> {
  const waiting = new Set(openComments(item).map((comment) => comment.id));
  const tests = new Map(item.comments.map((comment) => [comment.id, comment]));
  const latest = new Map(
    item.comments
      .filter((comment) => comment.kind === "result")
      .map((comment) => [comment.testId, comment.id]),
  );
  const decisions = new Set(
    item.comments.filter((comment) => comment.kind === "decided").map((comment) => comment.at),
  );
  const entries: Array<ThreadEntry & { readonly routine?: boolean }> = item.comments
    .filter((comment) => !waiting.has(comment.id))
    // what the agents proved stands in the Testing section, not the thread.
    .filter((comment) => !(options.testing && comment.kind === "proof"))
    // His answer to something raised is kept twice, as a reply and as the decision.
    .filter(
      (comment) =>
        !(comment.kind === "note" && /^Re: /.test(comment.text) && decisions.has(comment.at)),
    )
    .map((comment) => {
      const { id, at, images } = comment;
      const text = withoutChatIds(comment.text);
      if (isRoutine(comment))
        return {
          kind: "said",
          id,
          at,
          who: "agent",
          label: null,
          images: [],
          routine: true,
          text: comment.withdrawnAt
            ? `Taken back: ${clipWords(firstLine(plainLine(comment.text)), LINE_MAX)}`
            : plainLine(comment.text.replace(STAGE, "")),
        };
      if (comment.kind === "decided") {
        // The hub writes an answer down as "<question> → <answer>".
        const split = text.indexOf(" → ");
        return {
          kind: "decided",
          id,
          at,
          question: split < 0 ? null : text.slice(0, split),
          text: split < 0 ? text : text.slice(split + 3),
        };
      }
      if (comment.kind === "result")
        return {
          kind: "result",
          id,
          at,
          images,
          text,
          outcome: comment.outcome === "fail" ? "fail" : "pass",
          testId: comment.testId,
          test: comment.testId ? firstLine(tests.get(comment.testId)?.text ?? "") || null : null,
          current: latest.get(comment.testId) === id,
        };
      return {
        kind: "said",
        id,
        at,
        images,
        text,
        who: comment.by === "agent" ? "agent" : "you",
        label:
          comment.kind === "test"
            ? options.testing
              ? "Asked for your review"
              : "Asked you to test"
            : comment.kind === "proof"
              ? "Proved"
              : comment.kind === "question"
                ? comment.withDev
                  ? "A helper asked the developer"
                  : "Asked you"
                : comment.kind === "interpretation"
                  ? "What I took from your review"
                  : comment.reply === "feedback"
                    ? "Feedback"
                    : null,
      };
    });
  for (const { at, text } of item.feedback ?? [])
    entries.push({
      kind: "said",
      id: `f-${at}`,
      at,
      who: "you",
      label: "Feedback",
      text,
      images: [],
    });
  const thread: ThreadEntry[] = [];
  if (item.details || item.images.length > 0)
    thread.push({
      kind: "said",
      id: "asked",
      at: "",
      who: "you",
      label: "What was asked",
      text: withoutChatIds(item.details ?? ""),
      images: item.images,
    });
  for (const { routine, ...entry } of entries.toSorted((a, b) => a.at.localeCompare(b.at))) {
    const last = thread.at(-1);
    if (!routine || entry.kind !== "said") {
      thread.push(entry as ThreadEntry);
      continue;
    }
    const line = { id: entry.id, at: entry.at, text: entry.text };
    if (last?.kind === "updates")
      thread[thread.length - 1] = { ...last, at: entry.at, lines: [...last.lines, line] };
    else thread.push({ kind: "updates", id: entry.id, at: entry.at, lines: [line] });
  }
  return thread;
}
